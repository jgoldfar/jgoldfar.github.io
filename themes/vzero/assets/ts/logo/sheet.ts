/**
 * The drawing sheet: consumes the interpreter's events (events.ts) once per
 * animation frame and draws them on two stacked canvases: `paper` for the
 * finished drawing, `sprite` for the turtle and the line being drawn
 * (cleared every frame, so the paper is only ever added to).
 *
 * The turtle's screen (SETSCREENSIZE, 300 x 300 by default) is scaled to
 * fit the sheet, so a drawing looks the same at any size; the sheet beyond
 * it is tinted, and the graph paper follows the scale. Line widths are in
 * screen units, the turtle and labels in CSS px.
 *
 * Animation: the turtle moves at BASE_SPEED, accelerating the longer it
 * stays busy, so short programs are watchable and long ones don't drag.
 * `instant()` (prefers-reduced-motion) draws everything at once. Arcs and
 * labels appear at once.
 *
 * Since the last clear, the drawing is kept as a display list to redraw
 * crisply when the sheet is resized: finished segments in a Float64Array
 * (Float32 would lose precision on large coordinates), and `marks` for
 * pen changes, arcs and labels, each at the segment count it came after.
 * Past MAX_RETAINED segments or MAX_MARKS marks, a resize copies the old
 * bitmap instead.
 *
 * The paper canvas is transparent over the CSS graph paper, so PENERASE
 * clears pixels (the paper shows through, whatever SETBACKGROUND chose)
 * and PENREVERSE uses "xor" compositing (drawing twice clears; antialiased
 * edges may leave a faint trace).
 */
import type { DrawEvent, EventQueue, PenEvent, PenMode, PrintKind } from "./events.ts";
import { formatNumber } from "./format.ts";
import { DEFAULT_PEN, DEFAULT_SCREEN } from "./turtle.ts";

export interface SheetOptions {
  readonly onPrint: (text: string, kind: PrintKind) => void;
  readonly instant: () => boolean;
}

type Mark = { readonly at: number; readonly e: PenEvent | Extract<DrawEvent, { t: "arc" | "label" }> };

const BASE_SPEED = 0.35; // px per ms
const ACCEL = 0.0012; // px per ms, gained per ms of continuous drawing
const MAX_SPEED = 12;
const MAX_EVENTS_PER_FRAME = 20_000;
const MAX_RETAINED = 250_000; // segments (4 doubles each)
const MAX_MARKS = 50_000;
/** Thinnest line drawn, in CSS px: SETPENSIZE 1 is still legible. */
const MIN_WIDTH = 1.5;
const LABEL_PX = 13;
/** Space kept around the screen, CSS px. */
const PAD = 8;
const COMPOSITE: Readonly<Record<PenMode, GlobalCompositeOperation>> = {
  paint: "source-over",
  erase: "destination-out",
  reverse: "xor",
};

export class Sheet {
  private x = 0;
  private y = 0;
  private h = 0;
  private shown = true;
  /** Distance already covered along the move event at the queue head. */
  private progress = 0;
  private waitUntil = 0;
  private activeSince = -1;
  private last = -1;
  /** The pen for the event at the queue head, and as it was at the last clear. */
  private style: PenEvent = DEFAULT_PEN;
  private baseStyle: PenEvent = DEFAULT_PEN;
  private segs = new Float64Array(4096);
  private nsegs = 0;
  private marks: Mark[] = [];
  private lossy = false;
  private drawn = 0;
  private width = 0;
  private height = 0;
  private dpr = 1;
  /** The screen (SETSCREENSIZE), in screen units, and CSS px per unit to fit it. */
  private screenW = DEFAULT_SCREEN;
  private screenH = DEFAULT_SCREEN;
  private scale = 1;
  private marginColor = "rgb(19 38 42 / 0.05)";
  private paperColor = "#fbfaf4";
  private turtleColor = "#c2410c";
  private font = `${LABEL_PX}px monospace`;
  private readonly paperCtx: CanvasRenderingContext2D;
  private readonly spriteCtx: CanvasRenderingContext2D;

  constructor(
    private readonly paper: HTMLCanvasElement,
    private readonly sprite: HTMLCanvasElement,
    private readonly queue: EventQueue,
    private readonly opts: SheetOptions,
  ) {
    this.paperCtx = paper.getContext("2d")!;
    this.spriteCtx = sprite.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(paper.parentElement!);
  }

  /** True while events are waiting or a WAIT is running. */
  get busy(): boolean {
    return this.queue.size > 0 || this.waitUntil > performance.now();
  }

  /** A text alternative for the canvas. */
  describe(): string {
    const r = (n: number): string => formatNumber(Math.round(n * 100) / 100);
    const lines = this.drawn === 1 ? "1 line" : `${this.drawn} lines`;
    return `Turtle drawing, ${lines}. Turtle at ${r(this.x)}, ${r(this.y)}, heading ${r(this.h)}${this.shown ? "" : " (hidden)"}.`;
  }

  /** Animates the next slice of events; call once per animation frame. */
  tick(now: number): void {
    const dt = this.last < 0 ? 0 : Math.min(50, now - this.last);
    this.last = now;
    if (this.queue.size === 0 && now >= this.waitUntil) {
      this.activeSince = -1;
      return;
    }
    if (this.opts.instant()) {
      this.flush();
      return;
    }
    if (this.activeSince < 0) this.activeSince = now;
    const speed = Math.min(MAX_SPEED, BASE_SPEED + ACCEL * (now - this.activeSince));
    this.run((dt * speed) / this.scale, now);
    this.drawSprite();
  }

  /** Shows everything queued at once (Stop, reduced motion). */
  flush(): void {
    while (this.queue.size > 0) this.run(Infinity, Infinity);
    this.waitUntil = 0;
    this.drawSprite();
  }

  private run(budget: number, now: number): void {
    const ctx = this.paperCtx;
    // Segments waiting to be stroked as one path, in the current style.
    const batch: number[] = [];
    const flushBatch = (): void => {
      if (batch.length > 0) this.stroke(ctx, batch, 0, batch.length, this.style);
      batch.length = 0;
    };
    for (let n = 0; n < MAX_EVENTS_PER_FRAME; n++) {
      if (now < this.waitUntil) break;
      const e = this.queue.peek();
      if (!e) break;
      if (e.t === "move") {
        const len = Math.hypot(e.x1 - e.x0, e.y1 - e.y0);
        const left = len - this.progress;
        if (left > budget) {
          this.progress += budget;
          const k = this.progress / len;
          this.x = e.x0 + (e.x1 - e.x0) * k;
          this.y = e.y0 + (e.y1 - e.y0) * k;
          break;
        }
        budget -= left;
        this.progress = 0;
        this.x = e.x1;
        this.y = e.y1;
        if (e.pen) {
          batch.push(e.x0, e.y0, e.x1, e.y1);
          this.retain(e.x0, e.y0, e.x1, e.y1);
          this.drawn++;
        }
      } else if (e.t === "clear" || e.t === "clean") {
        batch.length = 0; // drawn before the clear: gone anyway
        this.erase();
        if (e.t === "clear") this.x = this.y = this.h = 0;
      } else if (e.t === "screen") {
        flushBatch(); // before the redraw, which includes it
        this.rebuild(() => {
          this.screenW = e.w;
          this.screenH = e.h;
        });
      } else if (e.t === "pen") {
        flushBatch();
        this.style = e;
        this.mark(e);
      } else if (e.t === "arc" || e.t === "label") {
        flushBatch();
        this.draw(ctx, e, this.style);
        this.mark(e);
        if (e.t === "arc") this.drawn++;
      } else {
        this.apply(e, now);
      }
      this.queue.shift();
    }
    flushBatch();
  }

  private apply(e: DrawEvent, now: number): void {
    switch (e.t) {
      case "turn":
        this.h = e.h;
        break;
      case "show":
        this.shown = e.v;
        break;
      case "jump":
        this.x = e.x;
        this.y = e.y;
        break;
      case "bg":
        this.paperColor = e.color;
        this.paper.parentElement!.style.backgroundColor = e.color;
        break;
      case "print":
        this.opts.onPrint(e.text, e.kind);
        break;
      case "wait":
        if (Number.isFinite(now)) this.waitUntil = now + e.ms;
        break;
      default:
        break;
    }
  }

  private erase(): void {
    this.nsegs = 0;
    this.marks = [];
    this.baseStyle = this.style;
    this.drawn = 0;
    this.lossy = false;
    this.paperCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.paperCtx.clearRect(0, 0, this.paper.width, this.paper.height);
  }

  private retain(x0: number, y0: number, x1: number, y1: number): void {
    if (this.lossy) return;
    let i = this.nsegs * 4;
    if (i + 4 > this.segs.length) {
      if (this.segs.length >= MAX_RETAINED * 4) {
        this.lossy = true;
        return;
      }
      const grown = new Float64Array(Math.min(this.segs.length * 2, MAX_RETAINED * 4));
      grown.set(this.segs);
      this.segs = grown;
    }
    const s = this.segs;
    s[i++] = x0;
    s[i++] = y0;
    s[i++] = x1;
    s[i] = y1;
    this.nsegs++;
  }

  private mark(e: Mark["e"]): void {
    if (this.lossy) return;
    if (this.marks.length >= MAX_MARKS) {
      this.lossy = true;
      return;
    }
    this.marks.push({ at: this.nsegs, e });
  }

  /** Screen units (origin centre, y up) to device pixels. */
  private toDevice(ctx: CanvasRenderingContext2D): void {
    const d = this.dpr;
    const k = d * this.scale;
    ctx.setTransform(k, 0, 0, -k, (this.width / 2) * d, (this.height / 2) * d);
  }

  private pen(ctx: CanvasRenderingContext2D, style: PenEvent): void {
    ctx.globalCompositeOperation = COMPOSITE[style.mode];
    ctx.lineWidth = Math.max(MIN_WIDTH / this.scale, style.width);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
  }

  /** Strokes segments data[start..end) (4 numbers each) as one path. */
  private stroke(ctx: CanvasRenderingContext2D, data: ArrayLike<number>, start: number, end: number, style: PenEvent): void {
    this.toDevice(ctx);
    this.pen(ctx, style);
    ctx.beginPath();
    for (let i = start; i < end; i += 4) {
      ctx.moveTo(data[i]!, data[i + 1]!);
      ctx.lineTo(data[i + 2]!, data[i + 3]!);
    }
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  }

  private draw(ctx: CanvasRenderingContext2D, e: Extract<DrawEvent, { t: "arc" | "label" }>, style: PenEvent): void {
    this.pen(ctx, style);
    if (e.t === "arc") {
      this.toDevice(ctx);
      ctx.beginPath();
      if (Math.abs(e.a) >= 360) {
        ctx.ellipse(e.x, e.y, e.rx, e.ry, 0, 0, 2 * Math.PI);
      } else {
        // y is up here, so maths angles run anticlockwise; headings clockwise from north.
        const start = ((90 - e.h) * Math.PI) / 180;
        ctx.ellipse(e.x, e.y, e.rx, e.ry, 0, start, start - (e.a * Math.PI) / 180, e.a > 0);
      }
      ctx.stroke();
    } else {
      // Text upright: device pixels, y down, at the turtle's point.
      const d = this.dpr;
      ctx.setTransform(d, 0, 0, d, (this.width / 2 + e.x * this.scale) * d, (this.height / 2 - e.y * this.scale) * d);
      ctx.font = this.font;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(e.text, 0, 0);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  private drawSprite(): void {
    const c = this.spriteCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.sprite.width, this.sprite.height);
    this.drawMargin(c);
    const e = this.queue.peek();
    if (e && e.t === "move" && e.pen && this.progress > 0) {
      // The line in progress, on the sprite canvas: an erasing pen shows as paper.
      const s = this.style;
      const live: PenEvent = { t: "pen", color: s.mode === "erase" ? this.paperColor : s.color, width: s.width, mode: "paint" };
      this.stroke(c, [e.x0, e.y0, this.x, this.y], 0, 4, live);
    }
    if (!this.shown) return;
    this.toDevice(c);
    c.translate(this.x, this.y);
    c.scale(1 / this.scale, 1 / this.scale); // the turtle stays the same size
    c.rotate((-this.h * Math.PI) / 180); // headings turn clockwise
    c.beginPath();
    c.moveTo(0, 11);
    c.lineTo(-7, -6);
    c.lineTo(7, -6);
    c.closePath();
    c.globalAlpha = 0.25;
    c.fillStyle = this.turtleColor;
    c.fill();
    c.globalAlpha = 1;
    c.lineWidth = 1.5;
    c.lineJoin = "round";
    c.strokeStyle = this.turtleColor;
    c.stroke();
  }

  /** Redraws the display list on a cleared paper. */
  private redraw(): void {
    const ctx = this.paperCtx;
    let style = this.baseStyle;
    let from = 0;
    for (const m of this.marks) {
      if (m.at > from) this.stroke(ctx, this.segs, from * 4, m.at * 4, style);
      from = m.at;
      if (m.e.t === "pen") style = m.e;
      else this.draw(ctx, m.e, style);
    }
    if (this.nsegs > from) this.stroke(ctx, this.segs, from * 4, this.nsegs * 4, style);
  }

  private resize(): void {
    const box = this.paper.parentElement!.getBoundingClientRect();
    const w = Math.round(box.width);
    const h = Math.round(box.height);
    const dpr = window.devicePixelRatio || 1;
    if ((w === this.width && h === this.height && dpr === this.dpr) || w === 0 || h === 0) return;
    this.rebuild(() => {
      for (const canvas of [this.paper, this.sprite]) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      const style = getComputedStyle(this.paper);
      if (!this.paper.parentElement!.style.backgroundColor) {
        this.paperColor = style.getPropertyValue("--logo-paper").trim() || this.paperColor;
      }
      this.turtleColor = style.getPropertyValue("--logo-turtle").trim() || this.turtleColor;
      this.marginColor = style.getPropertyValue("--logo-margin").trim() || this.marginColor;
      this.font = `${LABEL_PX}px ${style.fontFamily || "monospace"}`;
    });
  }

  /**
   * Repaints the paper after `change` (a new sheet size or screen size):
   * from the display list, or, if that's incomplete, by scaling a copy of
   * the old bitmap.
   */
  private rebuild(change: () => void): void {
    const oldScale = this.scale;
    let snapshot: HTMLCanvasElement | null = null;
    if (this.lossy && this.paper.width > 0) {
      snapshot = document.createElement("canvas");
      snapshot.width = this.paper.width;
      snapshot.height = this.paper.height;
      snapshot.getContext("2d")!.drawImage(this.paper, 0, 0);
    }
    change();
    this.fit();
    const ctx = this.paperCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.paper.width, this.paper.height);
    if (snapshot) {
      const k = this.scale / oldScale;
      const sw = snapshot.width * k;
      const sh = snapshot.height * k;
      ctx.drawImage(snapshot, (this.paper.width - sw) / 2, (this.paper.height - sh) / 2, sw, sh);
    } else {
      this.redraw();
    }
    this.drawSprite();
  }

  /** The scale that fits the screen in the sheet, and graph paper to match: 20 steps a square, halved or doubled to stay 14-40 px. */
  private fit(): void {
    const fx = (this.width - 2 * PAD) / this.screenW;
    const fy = (this.height - 2 * PAD) / this.screenH;
    this.scale = Math.max(1e-6, Math.min(fx, fy));
    let cell = 20 * this.scale;
    while (cell < 14) cell *= 2;
    while (cell >= 40) cell /= 2;
    const box = this.paper.parentElement!.style;
    box.backgroundSize = `${cell}px ${cell}px`;
    // The tiles' lines are at their top and left edges: put one through the origin.
    box.backgroundPosition = `calc(50% + ${cell / 2}px) calc(50% + ${cell / 2}px)`;
  }

  /** Tints the sheet outside the screen, so its edge shows (it's where WRAP and FENCE act). */
  private drawMargin(c: CanvasRenderingContext2D): void {
    const d = this.dpr;
    const w = this.screenW * this.scale;
    const h = this.screenH * this.scale;
    if (w >= this.width && h >= this.height) return;
    c.setTransform(d, 0, 0, d, 0, 0);
    c.beginPath();
    c.rect(0, 0, this.width, this.height);
    c.rect((this.width - w) / 2, (this.height - h) / 2, w, h);
    c.fillStyle = this.marginColor;
    c.fill("evenodd");
  }
}
