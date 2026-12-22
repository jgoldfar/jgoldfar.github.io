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
 * `instant()` (prefers-reduced-motion) draws everything at once. Arcs,
 * labels and fills appear at once.
 *
 * The display list (display.ts) keeps the drawing since the last clear, to
 * redraw it crisply at a new size and to save it as PNG or SVG; if it's
 * incomplete (`lossy`), a resize scales a copy of the old bitmap and PNG
 * crops the paper instead.
 *
 * The paper canvas is transparent over the CSS graph paper, so PENERASE
 * clears pixels (the paper shows through, whatever SETBACKGROUND chose)
 * and PENREVERSE uses "xor" compositing (drawing twice clears; antialiased
 * edges may leave a faint trace). FILL floods pixels (floodFill below).
 */
import { DisplayList, type Painter, type Shape } from "./display.ts";
import type { DrawEvent, EventQueue, PenEvent, PenMode, PrintKind } from "./events.ts";
import { formatNumber } from "./format.ts";
import { toSVG } from "./svg.ts";
import { DEFAULT_SCREEN } from "./turtle.ts";

export interface SheetOptions {
  readonly onPrint: (text: string, kind: PrintKind) => void;
  readonly instant: () => boolean;
  /** HELP asked for a command's example, in order with the printed lines. */
  readonly onExample: (name: string) => void;
}

/** Where screen units land on a canvas: device px per unit, and the origin in device px. */
interface View {
  readonly k: number;
  readonly ox: number;
  readonly oy: number;
}

const BASE_SPEED = 0.35; // px per ms
const ACCEL = 0.0012; // px per ms, gained per ms of continuous drawing
const MAX_SPEED = 12;
const MAX_EVENTS_PER_FRAME = 20_000;
/** Thinnest line drawn, in CSS px: SETPENSIZE 1 is still legible. */
const MIN_WIDTH = 1.5;
const LABEL_PX = 13;
/** Space kept around the screen, CSS px. */
const PAD = 8;
/** A saved PNG's longer side, px: at least what's on screen, within these. */
const PNG_MIN = 1200;
const PNG_MAX = 4096;
/** FILL: how far (0-255, premultiplied) a pixel may differ from the one under the turtle and still be filled. */
const FILL_TOLERANCE = 64;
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
  private readonly list = new DisplayList();
  private width = 0;
  private height = 0;
  private dpr = 1;
  /** The screen (SETSCREENSIZE), in screen units, and CSS px per unit to fit it. */
  private screenW = DEFAULT_SCREEN;
  private screenH = DEFAULT_SCREEN;
  private scale = 1;
  private view: View = { k: 1, ox: 0, oy: 0 };
  private marginColor = "rgb(19 38 42 / 0.05)";
  private paperColor = "#fbfaf4";
  private turtleColor = "#c2410c";
  private fontFamily = "monospace";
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
    const n = this.list.drawn;
    const lines = n === 1 ? "1 line" : `${n} lines`;
    const { labels, fills } = this.list.summary();
    const filled = fills === 0 ? "" : fills === 1 ? ", 1 filled area" : `, ${fills} filled areas`;
    // What a sighted visitor can read: the labels (the first few).
    const shown = labels.slice(0, 5).map((l) => `"${l}"`).join(", ");
    const text = labels.length === 0 ? "" : ` Labels: ${shown}${labels.length > 5 ? ` and ${labels.length - 5} more` : ""}.`;
    return `Turtle drawing, ${lines}${filled}.${text} Turtle at ${r(this.x)}, ${r(this.y)}, heading ${r(this.h)}${this.shown ? "" : " (hidden)"}.`;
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

  // Saving ------------------------------------------------------------------

  /** The screen as a PNG, on its background, without the turtle or graph paper. */
  png(): Promise<Blob | null> {
    const longer = Math.max(this.screenW, this.screenH);
    const k = Math.min(PNG_MAX / longer, Math.max(this.scale * this.dpr, PNG_MIN / longer));
    const w = Math.max(1, Math.round(this.screenW * k));
    const h = Math.max(1, Math.round(this.screenH * k));
    const out = canvas(w, h);
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = this.paperColor;
    ctx.fillRect(0, 0, w, h);
    if (this.list.lossy) {
      // Crop the screen from the paper as it is.
      const d = this.dpr;
      const sw = this.screenW * this.scale * d;
      const sh = this.screenH * this.scale * d;
      ctx.drawImage(this.paper, this.view.ox - sw / 2, this.view.oy - sh / 2, sw, sh, 0, 0, w, h);
    } else {
      // Drawn on its own layer first, so erasing clears to the background.
      const layer = canvas(w, h);
      this.paint(layer.getContext("2d")!, { k, ox: w / 2, oy: h / 2 });
      ctx.drawImage(layer, 0, 0);
    }
    return new Promise((resolve) => out.toBlob(resolve, "image/png"));
  }

  /** The screen as SVG, or why it can't be: fills are pixels, and a lossy list is incomplete. */
  svg(): string | "fills" | "too big" {
    if (this.list.lossy) return "too big";
    if (this.list.has((e) => e.t === "fill")) return "fills";
    return toSVG(this.list, {
      width: this.screenW,
      height: this.screenH,
      background: this.paperColor,
      minWidth: MIN_WIDTH / this.scale,
      labelSize: LABEL_PX / this.scale,
      font: this.fontFamily,
    });
  }

  // Drawing -----------------------------------------------------------------

  private run(budget: number, now: number): void {
    const ctx = this.paperCtx;
    const list = this.list;
    // Segments waiting to be stroked as one path, in the current style.
    const batch: number[] = [];
    const flushBatch = (): void => {
      if (batch.length > 0) this.stroke(ctx, batch, 0, batch.length, list.style);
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
        if (e.pen) batch.push(e.x0, e.y0, e.x1, e.y1);
        list.apply(e);
      } else if (e.t === "clear" || e.t === "clean") {
        batch.length = 0; // drawn before the clear: gone anyway
        list.apply(e);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.paper.width, this.paper.height);
        if (e.t === "clear") this.x = this.y = this.h = 0;
      } else if (e.t === "screen") {
        flushBatch(); // before the redraw, which includes it
        this.rebuild(() => {
          this.screenW = e.w;
          this.screenH = e.h;
        });
      } else if (e.t === "pen") {
        flushBatch();
        list.apply(e);
      } else if (e.t === "arc" || e.t === "label" || e.t === "fill" || e.t === "poly") {
        flushBatch();
        this.shape(ctx, e, list.style, this.view);
        list.apply(e);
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
      case "example":
        this.opts.onExample(e.name);
        break;
      case "wait":
        if (Number.isFinite(now)) this.waitUntil = now + e.ms;
        break;
      default:
        break;
    }
  }

  /** Screen units (origin centre, y up) to device pixels. */
  private toDevice(ctx: CanvasRenderingContext2D, v: View = this.view): void {
    ctx.setTransform(v.k, 0, 0, -v.k, v.ox, v.oy);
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
  private stroke(
    ctx: CanvasRenderingContext2D,
    data: ArrayLike<number>,
    start: number,
    end: number,
    style: PenEvent,
    v: View = this.view,
  ): void {
    this.toDevice(ctx, v);
    this.pen(ctx, style);
    ctx.beginPath();
    for (let i = start; i < end; i += 4) {
      ctx.moveTo(data[i]!, data[i + 1]!);
      ctx.lineTo(data[i + 2]!, data[i + 3]!);
    }
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  }

  private shape(ctx: CanvasRenderingContext2D, e: Shape, style: PenEvent, v: View): void {
    if (e.t === "fill") {
      floodFill(ctx, v.ox + e.x * v.k, v.oy - e.y * v.k, style.color);
      return;
    }
    if (e.t === "poly") {
      // Behind everything drawn so far, as on empty paper; even-odd, so a star has a hole.
      this.toDevice(ctx, v);
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.moveTo(e.pts[0]!, e.pts[1]!);
      for (let i = 2; i < e.pts.length; i += 2) ctx.lineTo(e.pts[i]!, e.pts[i + 1]!);
      ctx.closePath();
      ctx.fill("evenodd");
      ctx.globalCompositeOperation = "source-over";
      return;
    }
    this.pen(ctx, style);
    if (e.t === "arc") {
      this.toDevice(ctx, v);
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
      // Text upright, in device px, at the turtle's point; as big as LABEL_PX looks on the sheet.
      ctx.setTransform(1, 0, 0, 1, v.ox + e.x * v.k, v.oy - e.y * v.k);
      ctx.font = `${(LABEL_PX * v.k) / this.scale}px ${this.fontFamily}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(e.text, 0, 0);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  /** Replays the display list onto a cleared canvas. */
  private paint(ctx: CanvasRenderingContext2D, v: View): void {
    const painter: Painter = {
      segments: (data, start, end, style) => this.stroke(ctx, data, start, end, style, v),
      shape: (e, style) => this.shape(ctx, e, style, v),
    };
    this.list.replay(painter);
  }

  private drawSprite(): void {
    const c = this.spriteCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.sprite.width, this.sprite.height);
    this.drawMargin(c);
    const e = this.queue.peek();
    if (e && e.t === "move" && e.pen && this.progress > 0) {
      // The line in progress, on the sprite canvas: an erasing pen shows as paper.
      const s = this.list.style;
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
      this.fontFamily = style.fontFamily || this.fontFamily;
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
    if (this.list.lossy && this.paper.width > 0) {
      snapshot = canvas(this.paper.width, this.paper.height);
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
      this.paint(ctx, this.view);
    }
    this.drawSprite();
  }

  /** The scale that fits the screen in the sheet, and graph paper to match: 20 steps a square, halved or doubled to stay 14-40 px. */
  private fit(): void {
    const fx = (this.width - 2 * PAD) / this.screenW;
    const fy = (this.height - 2 * PAD) / this.screenH;
    this.scale = Math.max(1e-6, Math.min(fx, fy));
    const d = this.dpr;
    this.view = { k: this.scale * d, ox: (this.width / 2) * d, oy: (this.height / 2) * d };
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

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * FILL on a canvas's pixels: the region of pixels like the one at (px, py)
 * (device px), found a row at a time, grown by one pixel so it reaches
 * under antialiased edges, and painted in `color`. A region of empty paper
 * is painted behind what's drawn ("destination-over"), so line edges stay
 * smooth; a region already coloured is painted over. Work is in the
 * region's bounding box only.
 */
function floodFill(ctx: CanvasRenderingContext2D, px: number, py: number, color: string): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sx = Math.floor(px);
  const sy = Math.floor(py);
  if (!(sx >= 0 && sy >= 0 && sx < w && sy < h)) return;
  const d = ctx.getImageData(0, 0, w, h).data;
  // Premultiplied, so empty pixels match whatever their stored colour.
  const s = (sy * w + sx) * 4;
  const sa = d[s + 3]!;
  const sr = (d[s]! * sa) / 255;
  const sg = (d[s + 1]! * sa) / 255;
  const sb = (d[s + 2]! * sa) / 255;
  const T = FILL_TOLERANCE;
  const mask = new Uint8Array(w * h);
  const like = (p: number): boolean => {
    if (mask[p]) return false;
    const i = p * 4;
    const a = d[i + 3]!;
    return (
      Math.abs(a - sa) <= T &&
      Math.abs((d[i]! * a) / 255 - sr) <= T &&
      Math.abs((d[i + 1]! * a) / 255 - sg) <= T &&
      Math.abs((d[i + 2]! * a) / 255 - sb) <= T
    );
  };
  let x0 = sx, x1 = sx, y0 = sy, y1 = sy;
  const stack = [sx, sy];
  while (stack.length > 0) {
    const y = stack.pop()!;
    const x = stack.pop()!;
    const row = y * w;
    if (!like(row + x)) continue;
    let l = x;
    let r = x;
    while (l > 0 && like(row + l - 1)) l--;
    while (r < w - 1 && like(row + r + 1)) r++;
    mask.fill(1, row + l, row + r + 1);
    if (l < x0) x0 = l;
    if (r > x1) x1 = r;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    // One seed for each run of like pixels in the rows above and below.
    for (const ny of [y - 1, y + 1]) {
      if (ny < 0 || ny >= h) continue;
      const nrow = ny * w;
      for (let i = l; i <= r; i++) {
        if (!like(nrow + i)) continue;
        stack.push(i, ny);
        while (i < r && like(nrow + i + 1)) i++;
      }
    }
  }
  // Grow by one pixel, into the box (also grown by one).
  x0 = Math.max(0, x0 - 1);
  y0 = Math.max(0, y0 - 1);
  x1 = Math.min(w - 1, x1 + 1);
  y1 = Math.min(h - 1, y1 + 1);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const n = parseInt(color.slice(1), 16);
  const cr = (n >> 16) & 255;
  const cg = (n >> 8) & 255;
  const cb = n & 255;
  const out = new ImageData(bw, bh);
  const o = out.data;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = y * w + x;
      const hit =
        mask[p] || (x > 0 && mask[p - 1]) || (x < w - 1 && mask[p + 1]) || (y > 0 && mask[p - w]) || (y < h - 1 && mask[p + w]);
      if (!hit) continue;
      const i = ((y - y0) * bw + (x - x0)) * 4;
      o[i] = cr;
      o[i + 1] = cg;
      o[i + 2] = cb;
      o[i + 3] = 255;
    }
  }
  const tile = canvas(bw, bh);
  tile.getContext("2d")!.putImageData(out, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = sa <= T ? "destination-over" : "source-over";
  ctx.drawImage(tile, x0, y0);
  ctx.restore();
}
