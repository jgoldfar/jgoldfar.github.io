/**
 * The drawing since the last clear, as a display list: what the sheet
 * replays to redraw at a new size, and what PNG and SVG export (svg.ts)
 * are made from. No DOM here, so it's tested in Node.
 *
 * Finished segments go in a Float64Array (Float32 would lose precision on
 * large coordinates), four numbers each; `marks` hold pen changes, arcs,
 * labels and fills, each at the segment count it came after. Past
 * MAX_RETAINED segments or MAX_MARKS marks the list is `lossy` (it stops
 * recording until the next clear) and the sheet falls back to copying its
 * bitmap.
 */
import type { DrawEvent, PenEvent } from "./events.ts";
import { DEFAULT_PEN } from "./turtle.ts";

export type Shape = Extract<DrawEvent, { t: "arc" | "label" | "fill" | "poly" }>;
export type Mark = { readonly at: number; readonly e: PenEvent | Shape };

/** What a replay draws with: runs of segments in one style, and shapes. */
export interface Painter {
  segments(data: Float64Array, start: number, end: number, style: PenEvent): void;
  shape(e: Shape, style: PenEvent): void;
}

const MAX_RETAINED = 250_000; // segments
const MAX_MARKS = 50_000;

export class DisplayList {
  /** The pen now, and as it was at the last clear. */
  style: PenEvent = DEFAULT_PEN;
  private baseStyle: PenEvent = DEFAULT_PEN;
  private segs = new Float64Array(4096);
  private nsegs = 0;
  private marks: Mark[] = [];
  lossy = false;
  /** Lines and arcs drawn since the clear (for the canvas's description). */
  drawn = 0;

  /** Records a finished event; others (turns, prints...) are ignored. */
  apply(e: DrawEvent): void {
    switch (e.t) {
      case "move":
        if (e.pen) this.segment(e.x0, e.y0, e.x1, e.y1);
        break;
      case "pen":
        this.style = e;
        this.mark(e);
        break;
      case "arc":
      case "label":
      case "fill":
      case "poly":
        if (e.t === "arc") this.drawn++;
        this.mark(e);
        break;
      case "clear":
      case "clean":
        this.clear();
        break;
      default:
        break;
    }
  }

  clear(): void {
    this.nsegs = 0;
    this.marks = [];
    this.baseStyle = this.style;
    this.drawn = 0;
    this.lossy = false;
  }

  /** True if the pen at the last clear, or anything recorded since, passes the test (e.g. a fill, which SVG can't show). */
  has(test: (e: PenEvent | Shape) => boolean): boolean {
    return test(this.baseStyle) || this.marks.some((m) => test(m.e));
  }

  /** For the canvas's text description: label texts, and how many fills and FILLED shapes. */
  summary(): { readonly labels: readonly string[]; readonly fills: number } {
    const labels: string[] = [];
    let fills = 0;
    for (const m of this.marks) {
      if (m.e.t === "label") labels.push(m.e.text);
      else if (m.e.t === "fill" || m.e.t === "poly") fills++;
    }
    return { labels, fills };
  }

  replay(p: Painter): void {
    let style = this.baseStyle;
    let from = 0;
    for (const m of this.marks) {
      if (m.at > from) p.segments(this.segs, from * 4, m.at * 4, style);
      from = m.at;
      if (m.e.t === "pen") style = m.e;
      else p.shape(m.e, style);
    }
    if (this.nsegs > from) p.segments(this.segs, from * 4, this.nsegs * 4, style);
  }

  private segment(x0: number, y0: number, x1: number, y1: number): void {
    this.drawn++;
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
}
