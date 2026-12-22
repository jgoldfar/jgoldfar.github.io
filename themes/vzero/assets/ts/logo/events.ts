/**
 * What the interpreter asks the screen to do, in order. The interpreter
 * (and its turtle) only ever push events; the sheet (sheet.ts) consumes
 * them at its own pace, so printing stays in step with drawing and the
 * interpreter can be tested without a DOM.
 */
/** "echo": a line of a loaded program, shown as if typed. */
export type PrintKind = "out" | "error" | "info" | "echo";

/**
 * PENPAINT draws; PENERASE rubs out to the paper; PENREVERSE toggles, so
 * drawing the same line twice removes it.
 */
export type PenMode = "paint" | "erase" | "reverse";

/** How later lines, arcs and labels are drawn: a CSS colour, a width in turtle steps, a mode. */
export interface PenEvent {
  readonly t: "pen";
  readonly color: string;
  readonly width: number;
  readonly mode: PenMode;
}

export type DrawEvent =
  /** Turtle moves in a straight line, drawing if `pen`. */
  | { readonly t: "move"; readonly pen: boolean; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
  | { readonly t: "turn"; readonly h: number }
  | PenEvent
  /** SETBACKGROUND: the paper's colour (CSS). */
  | { readonly t: "bg"; readonly color: string }
  /** ARC centred on (x, y), from heading h clockwise through a degrees (an ellipse when scrunched). */
  | { readonly t: "arc"; readonly x: number; readonly y: number; readonly rx: number; readonly ry: number; readonly h: number; readonly a: number }
  /** The turtle reappears at (x, y) without drawing: it crossed the edge in WRAP mode, or SETSCRUNCH moved it. */
  | { readonly t: "jump"; readonly x: number; readonly y: number }
  /** SETSCREENSIZE: the area the sheet shows, in screen units. */
  | { readonly t: "screen"; readonly w: number; readonly h: number }
  /** FILL: the region around (x, y), bounded by anything drawn, in the pen colour. */
  | { readonly t: "fill"; readonly x: number; readonly y: number }
  /** FILLED: a polygon (x, y pairs) filled behind what's already drawn, even-odd. */
  | { readonly t: "poly"; readonly color: string; readonly pts: readonly number[] }
  /** LABEL: text with its lower left at (x, y). */
  | { readonly t: "label"; readonly x: number; readonly y: number; readonly text: string }
  /** CLEARSCREEN: erase the drawing, turtle home. */
  | { readonly t: "clear" }
  /** CLEAN: erase the drawing, turtle stays. */
  | { readonly t: "clean" }
  | { readonly t: "show"; readonly v: boolean }
  | { readonly t: "print"; readonly text: string; readonly kind: PrintKind }
  /** HELP on a command: the console shows its example here (help-examples.txt). */
  | { readonly t: "example"; readonly name: string }
  | { readonly t: "wait"; readonly ms: number };

/** FIFO with an amortised O(1) shift. */
export class EventQueue {
  private items: DrawEvent[] = [];
  private head = 0;

  get size(): number {
    return this.items.length - this.head;
  }

  push(e: DrawEvent): void {
    this.items.push(e);
  }

  peek(): DrawEvent | undefined {
    return this.items[this.head];
  }

  shift(): DrawEvent | undefined {
    const e = this.items[this.head];
    if (e === undefined) return undefined;
    this.head++;
    if (this.head === this.items.length) {
      this.items = [];
      this.head = 0;
    } else if (this.head >= 4096 && this.head * 2 >= this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return e;
  }

  /** Removes and returns everything queued. */
  drain(): DrawEvent[] {
    const out = this.items.slice(this.head);
    this.items = [];
    this.head = 0;
    return out;
  }
}
