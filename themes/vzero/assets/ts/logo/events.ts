/**
 * What the interpreter asks the screen to do, in order. The interpreter
 * (and its turtle) only ever push events; the sheet (sheet.ts) consumes
 * them at its own pace, so printing stays in step with drawing and the
 * interpreter can be tested without a DOM.
 */
/** "echo": a line of a loaded program, shown as if typed. */
export type PrintKind = "out" | "error" | "info" | "echo";

export type DrawEvent =
  /** Turtle moves in a straight line, drawing if `pen`. */
  | { readonly t: "move"; readonly pen: boolean; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
  | { readonly t: "turn"; readonly h: number }
  /** CLEARSCREEN: erase the drawing, turtle home. */
  | { readonly t: "clear" }
  /** CLEAN: erase the drawing, turtle stays. */
  | { readonly t: "clean" }
  | { readonly t: "show"; readonly v: boolean }
  | { readonly t: "print"; readonly text: string; readonly kind: PrintKind }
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
