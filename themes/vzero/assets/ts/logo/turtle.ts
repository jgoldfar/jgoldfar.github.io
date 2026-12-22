/**
 * Turtle state, in Logo coordinates: origin at the centre, y up, heading in
 * degrees clockwise from north. Every change is pushed as an event for the
 * sheet to animate; the state here is always ahead of what's on screen.
 *
 * The screen is a fixed area, SCREENSIZE turtle steps across (300 x 300
 * unless SETSCREENSIZE changes it, an extension: UCBLogo's screen is its
 * window), which the sheet scales to fit, so a program draws the same on
 * a phone and a desktop. At its edge the turtle wraps (WRAP, the default),
 * stops with an error (FENCE) or carries on out of sight (WINDOW).
 * SETSCRUNCH stretches what's drawn: events are in screen units (turtle
 * coordinates times the scrunch), the turtle's own state in turtle steps.
 *
 * Colours are UCBLogo's: a palette index, or [red green blue] from 0 to
 * 100. The turtle resolves them when it emits a "pen" or "bg" event, so
 * the sheet only sees CSS colours, and SETPALETTE changes later drawing,
 * never lines already drawn (as on any true-colour UCBLogo).
 */
import type { EventQueue, PenEvent, PenMode } from "./events.ts";
export type EdgeMode = "wrap" | "window" | "fence";
import { E, LogoError } from "./types.ts";

export type Rgb = readonly [number, number, number];
export type Color = number | Rgb;

/** UCBLogo's sixteen standard colours; SETPALETTE may change 8 and up. */
const STANDARD: readonly Rgb[] = [
  [0, 0, 0], [0, 0, 100], [0, 100, 0], [0, 100, 100], // black blue green cyan
  [100, 0, 0], [100, 0, 100], [100, 100, 0], [100, 100, 100], // red magenta yellow white
  [61, 38, 23], [77, 53, 7], [39, 64, 25], [47, 73, 73], // brown tan forest aqua
  [100, 58, 47], [56, 44, 82], [100, 64, 0], [72, 72, 72], // salmon purple orange grey
];
export const PALETTE_SIZE = 256;
/** Below this, SETPALETTE refuses (UCBLogo keeps 0-7 fixed). */
export const FIRST_SETTABLE = 8;
/**
 * The pen starts in the site's ink, not UCBLogo's black (a deliberate
 * deviation, so the examples keep the console's look); PENCOLOR outputs it
 * as a list. The paper is logo.css's --logo-paper.
 */
export const DEFAULT_INK: Rgb = [13, 38, 43];
export const DEFAULT_PAPER: Rgb = [98, 98, 96];

/** [r g b] (0-100) as a CSS hex colour. */
export function hex(c: Rgb): string {
  let s = "#";
  for (const v of c) s += Math.round((Math.min(100, Math.max(0, v)) * 255) / 100).toString(16).padStart(2, "0");
  return s;
}

export const DEFAULT_PEN: PenEvent = { t: "pen", color: hex(DEFAULT_INK), width: 1, mode: "paint" };

export const DEFAULT_SCREEN = 300;
/** SETSCREENSIZE's limits, in turtle steps across. */
export const MIN_SCREEN = 10;
export const MAX_SCREEN = 100_000;
/**
 * Edge crossings drawn for one move in WRAP mode; past that (fd 1e9 at a
 * slant), the turtle jumps to where the move ends, so no single
 * instruction outruns a time slice.
 */
export const MAX_WRAPS = 1000;
/** Points FILLED remembers; later moves still draw, but don't shape the fill. */
export const MAX_FILLED_POINTS = 100_000;

/** v wrapped into [-e, e]. */
function wrapped(v: number, e: number): number {
  const w = v - 2 * e * Math.floor((v + e) / (2 * e));
  return Math.min(e, Math.max(-e, w));
}

function normalize(h: number): number {
  const r = h % 360;
  return r < 0 ? r + 360 : r;
}

/** Unit vector for a heading; exact at the right angles, so a square closes. */
function unit(h: number): readonly [number, number] {
  switch (h) {
    case 0: return [0, 1];
    case 90: return [1, 0];
    case 180: return [0, -1];
    case 270: return [-1, 0];
  }
  const r = (h * Math.PI) / 180;
  return [Math.sin(r), Math.cos(r)];
}

export class Turtle {
  x = 0;
  y = 0;
  heading = 0;
  penDown = true;
  shown = true;
  mode: PenMode = "paint";
  penColor: Color = DEFAULT_INK;
  /** SETPENSIZE's [width height]; lines are drawn at the width. */
  penSize: readonly [number, number] = [1, 1];
  background: Color = DEFAULT_PAPER;
  edge: EdgeMode = "wrap";
  screen: readonly [number, number] = [DEFAULT_SCREEN, DEFAULT_SCREEN];
  scrunch: readonly [number, number] = [1, 1];
  private readonly palette: Rgb[] = [...STANDARD];

  constructor(private readonly out: EventQueue) {}

  forward(d: number): void {
    const [dx, dy] = unit(this.heading);
    this.moveTo(this.x + d * dx, this.y + d * dy);
  }

  turn(degrees: number): void {
    this.setHeading(this.heading + degrees);
  }

  setHeading(h: number): void {
    this.heading = normalize(h);
    this.out.push({ t: "turn", h: this.heading });
  }

  moveTo(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new LogoError("turtle out of bounds", E.TURTLE_BOUNDS);
    if (this.edge === "wrap") {
      this.wrapTo(x, y);
      return;
    }
    if (this.edge === "fence" && !this.inside(x, y)) throw new LogoError("turtle out of bounds", E.TURTLE_BOUNDS);
    this.line(this.x, this.y, x, y);
    this.x = x;
    this.y = y;
  }

  /** The edge, in turtle steps from the centre. */
  private get ex(): number {
    return this.screen[0] / 2 / this.scrunch[0];
  }

  private get ey(): number {
    return this.screen[1] / 2 / this.scrunch[1];
  }

  private inside(x: number, y: number): boolean {
    return Math.abs(x) <= this.ex && Math.abs(y) <= this.ey;
  }

  /** A straight move, in screen units. */
  private line(x0: number, y0: number, x1: number, y1: number): void {
    const [sx, sy] = this.scrunch;
    this.out.push({ t: "move", pen: this.penDown, x0: x0 * sx, y0: y0 * sy, x1: x1 * sx, y1: y1 * sy });
    this.visit(x1 * sx, y1 * sy);
  }

  /** Puts the turtle somewhere else at once, without drawing (an edge crossing). */
  private jump(x: number, y: number): void {
    this.x = x;
    this.y = y;
    const sx = x * this.scrunch[0];
    const sy = y * this.scrunch[1];
    this.out.push({ t: "jump", x: sx, y: sy });
    this.visit(sx, sy);
  }

  // FILLED: the points the turtle visits while its instructions run ---------

  private filledPath: number[] | null = null;

  beginFilled(): void {
    this.filledPath = [this.x * this.scrunch[0], this.y * this.scrunch[1]];
  }

  /** Ends FILLED: the polygon through every point visited, filled with `c` behind what's drawn. */
  endFilled(c: Color): void {
    const pts = this.filledPath;
    this.filledPath = null;
    if (pts !== null && pts.length >= 6) this.out.push({ t: "poly", color: hex(this.rgb(c)), pts });
  }

  /** An error or Stop inside FILLED: nothing is filled. */
  cancelFilled(): void {
    this.filledPath = null;
  }

  private visit(x: number, y: number): void {
    const p = this.filledPath;
    if (p !== null && p.length < MAX_FILLED_POINTS * 2) p.push(x, y);
  }

  /** Brings a turtle that's off the screen (after WINDOW or a smaller screen) back onto it. */
  private wrapHome(): void {
    if (!this.inside(this.x, this.y)) this.jump(wrapped(this.x, this.ex), wrapped(this.y, this.ey));
  }

  /** The move from here towards (tx, ty), split where it crosses an edge, continuing from the opposite one. */
  private wrapTo(tx: number, ty: number): void {
    let dx = tx - this.x;
    let dy = ty - this.y;
    this.wrapHome();
    const ex = this.ex;
    const ey = this.ey;
    let x = this.x;
    let y = this.y;
    for (let n = 0; ; n++) {
      const tX = dx > 0 && x + dx > ex ? (ex - x) / dx : dx < 0 && x + dx < -ex ? (-ex - x) / dx : Infinity;
      const tY = dy > 0 && y + dy > ey ? (ey - y) / dy : dy < 0 && y + dy < -ey ? (-ey - y) / dy : Infinity;
      const t = Math.min(tX, tY);
      if (t === Infinity) {
        this.line(x, y, x + dx, y + dy);
        this.x = x + dx;
        this.y = y + dy;
        return;
      }
      if (n === MAX_WRAPS) {
        this.jump(wrapped(x + dx, ex), wrapped(y + dy, ey));
        return;
      }
      let cx = t === tX ? (dx > 0 ? ex : -ex) : x + dx * t;
      let cy = t === tY ? (dy > 0 ? ey : -ey) : y + dy * t;
      this.line(x, y, cx, cy);
      dx = x + dx - cx;
      dy = y + dy - cy;
      if (t === tX) cx = -cx;
      if (t === tY) cy = -cy;
      this.jump(cx, cy);
      x = cx;
      y = cy;
    }
  }

  // The screen --------------------------------------------------------------

  setEdge(mode: EdgeMode): void {
    if (mode === "fence" && !this.inside(this.x, this.y)) throw new LogoError("turtle out of bounds", E.TURTLE_BOUNDS);
    this.edge = mode;
    if (mode === "wrap") this.wrapHome();
  }

  /** SETSCREENSIZE: the area the sheet shows, in turtle steps across (at scrunch 1). */
  setScreen(width: number, height: number): void {
    this.screen = [width, height];
    this.out.push({ t: "screen", w: width, h: height });
    if (this.edge === "wrap") this.wrapHome();
  }

  setScrunch(sx: number, sy: number): void {
    this.scrunch = [sx, sy];
    this.jump(this.x, this.y); // where the turtle shows has moved
    if (this.edge === "wrap") this.wrapHome();
  }

  /** Heading (0 = north) from the turtle to a point. */
  towards(x: number, y: number): number {
    return normalize((Math.atan2(x - this.x, y - this.y) * 180) / Math.PI);
  }

  /** HOME moves like SETXY 0 0, so it draws if the pen is down. */
  home(): void {
    this.moveTo(0, 0);
    this.setHeading(0);
  }

  /** CLEARSCREEN keeps the pen and background, as in UCBLogo. */
  clearScreen(): void {
    this.x = 0;
    this.y = 0;
    this.heading = 0;
    this.out.push({ t: "clear" });
  }

  clean(): void {
    this.out.push({ t: "clean" });
  }

  setPen(down: boolean): void {
    this.penDown = down;
  }

  setShown(shown: boolean): void {
    this.shown = shown;
    this.out.push({ t: "show", v: shown });
  }

  // Pen and colour ----------------------------------------------------------

  /** A palette entry; entries never set are black. */
  rgb(c: Color): Rgb {
    return typeof c === "number" ? (this.palette[c] ?? STANDARD[0]!) : c;
  }

  setPenColor(c: Color): void {
    this.penColor = c;
    this.emitPen();
  }

  setPenSize(width: number, height: number): void {
    this.penSize = [width, height];
    this.emitPen();
  }

  /** PENPAINT, PENERASE and PENREVERSE also put the pen down. */
  setMode(mode: PenMode): void {
    this.mode = mode;
    this.penDown = true;
    this.emitPen();
  }

  setBackground(c: Color): void {
    this.background = c;
    this.out.push({ t: "bg", color: hex(this.rgb(c)) });
  }

  setPalette(index: number, c: Rgb): void {
    this.palette[index] = c;
    if (this.penColor === index) this.emitPen();
    if (this.background === index) this.setBackground(index);
  }

  /** LABEL draws whether the pen is up or down, with its lower left at the turtle. */
  label(text: string): void {
    this.out.push({ t: "label", x: this.x * this.scrunch[0], y: this.y * this.scrunch[1], text });
  }

  /** FILL: floods the region under the turtle, out to anything drawn, in the pen colour (pen up or down). */
  fill(): void {
    this.out.push({ t: "fill", x: this.x * this.scrunch[0], y: this.y * this.scrunch[1] });
  }

  /**
   * ARC: part of a circle centred on the turtle, from its heading clockwise
   * through `angle` degrees (anticlockwise if negative); the turtle stays.
   */
  arc(angle: number, radius: number): void {
    if (!this.penDown || angle === 0 || radius === 0) return;
    const [sx, sy] = this.scrunch;
    const r = Math.abs(radius);
    this.out.push({ t: "arc", x: this.x * sx, y: this.y * sy, rx: r * sx, ry: r * sy, h: this.heading, a: angle });
  }

  private emitPen(): void {
    this.out.push({ t: "pen", color: hex(this.rgb(this.penColor)), width: this.penSize[0], mode: this.mode });
  }
}
