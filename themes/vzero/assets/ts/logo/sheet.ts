/**
 * The drawing sheet: consumes the interpreter's events (events.ts) once per
 * animation frame and draws them on two stacked canvases: `paper` for the
 * finished drawing, `sprite` for the turtle and the line being drawn
 * (cleared every frame, so the paper is only ever added to).
 *
 * Animation: the turtle moves at BASE_SPEED, accelerating the longer it
 * stays busy, so short programs are watchable and long ones don't drag.
 * `instant()` (prefers-reduced-motion) draws everything at once.
 *
 * Finished segments are kept (up to MAX_RETAINED) to redraw crisply when the
 * sheet is resized; beyond that, a resize copies the old bitmap instead.
 */
import type { DrawEvent, EventQueue, PrintKind } from "./events.ts";
import { formatNumber } from "./format.ts";

export interface SheetOptions {
  readonly onPrint: (text: string, kind: PrintKind) => void;
  readonly instant: () => boolean;
}

const BASE_SPEED = 0.35; // px per ms
const ACCEL = 0.0012; // px per ms, gained per ms of continuous drawing
const MAX_SPEED = 12;
const MAX_EVENTS_PER_FRAME = 20_000;
const MAX_RETAINED = 250_000; // segments (4 floats each)
const PEN_WIDTH = 1.5;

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
  private segs = new Float32Array(4096);
  private nsegs = 0;
  private lossy = false;
  private drawn = 0;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private ink = "#20616d";
  private turtleColor = "#c2410c";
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
    this.run(dt * speed, now);
    this.drawSprite();
  }

  /** Shows everything queued at once (Stop, reduced motion). */
  flush(): void {
    while (this.queue.size > 0) this.run(Infinity, Infinity);
    this.waitUntil = 0;
    this.drawSprite();
  }

  private run(budget: number, now: number): void {
    const batch: number[] = [];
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
      } else {
        this.apply(e, now);
      }
      this.queue.shift();
    }
    if (batch.length > 0) this.stroke(this.paperCtx, batch, batch.length);
  }

  private apply(e: DrawEvent, now: number): void {
    switch (e.t) {
      case "turn":
        this.h = e.h;
        break;
      case "show":
        this.shown = e.v;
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
    this.drawn = 0;
    this.lossy = false;
    this.paperCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.paperCtx.clearRect(0, 0, this.paper.width, this.paper.height);
  }

  private retain(x0: number, y0: number, x1: number, y1: number): void {
    if (this.lossy) return;
    if ((this.nsegs + 1) * 4 > this.segs.length) {
      if (this.segs.length >= MAX_RETAINED * 4) {
        this.lossy = true;
        return;
      }
      const grown = new Float32Array(Math.min(this.segs.length * 2, MAX_RETAINED * 4));
      grown.set(this.segs);
      this.segs = grown;
    }
    this.segs.set([x0, y0, x1, y1], this.nsegs * 4);
    this.nsegs++;
  }

  /** Logo coordinates (origin centre, y up) to device pixels. */
  private toDevice(ctx: CanvasRenderingContext2D): void {
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, -d, (this.width / 2) * d, (this.height / 2) * d);
  }

  private stroke(ctx: CanvasRenderingContext2D, data: ArrayLike<number>, end: number): void {
    this.toDevice(ctx);
    ctx.lineWidth = PEN_WIDTH;
    ctx.lineCap = "round";
    ctx.strokeStyle = this.ink;
    ctx.beginPath();
    for (let i = 0; i < end; i += 4) {
      ctx.moveTo(data[i]!, data[i + 1]!);
      ctx.lineTo(data[i + 2]!, data[i + 3]!);
    }
    ctx.stroke();
  }

  private drawSprite(): void {
    const c = this.spriteCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.sprite.width, this.sprite.height);
    const e = this.queue.peek();
    if (e && e.t === "move" && e.pen && this.progress > 0) {
      this.stroke(c, [e.x0, e.y0, this.x, this.y], 4);
    }
    if (!this.shown) return;
    this.toDevice(c);
    c.translate(this.x, this.y);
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

    let snapshot: HTMLCanvasElement | null = null;
    if (this.lossy && this.paper.width > 0) {
      snapshot = document.createElement("canvas");
      snapshot.width = this.paper.width;
      snapshot.height = this.paper.height;
      snapshot.getContext("2d")!.drawImage(this.paper, 0, 0);
    }
    for (const canvas of [this.paper, this.sprite]) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    const style = getComputedStyle(this.paper);
    this.ink = style.getPropertyValue("--logo-ink").trim() || this.ink;
    this.turtleColor = style.getPropertyValue("--logo-turtle").trim() || this.turtleColor;

    if (snapshot) {
      this.paperCtx.drawImage(
        snapshot,
        Math.round((this.paper.width - snapshot.width) / 2),
        Math.round((this.paper.height - snapshot.height) / 2),
      );
    } else if (this.nsegs > 0) {
      this.stroke(this.paperCtx, this.segs, this.nsegs * 4);
    }
    this.drawSprite();
  }
}
