/**
 * Turtle state, in Logo coordinates: origin at the centre, y up, heading in
 * degrees clockwise from north. Every change is pushed as an event for the
 * sheet to animate; the state here is always ahead of what's on screen.
 *
 * Phase 1 has no screen edge (UCBLogo's WINDOW mode); WRAP and FENCE come
 * in Phase 3.
 */
import type { EventQueue } from "./events.ts";
import { E, LogoError } from "./types.ts";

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
    this.out.push({ t: "move", pen: this.penDown, x0: this.x, y0: this.y, x1: x, y1: y });
    this.x = x;
    this.y = y;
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
}
