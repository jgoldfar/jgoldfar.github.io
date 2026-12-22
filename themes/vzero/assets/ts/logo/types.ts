/**
 * Logo data. A word is a string, or a number once arithmetic has produced
 * one (the reader only produces strings; "3" and 3 behave the same). A list
 * is a LogoList, immutable to Logo: list identity is the key for the
 * parser's cache. An array ({a b c} in source) is the one mutable kind of
 * data, and equal only to itself.
 */
export type Word = string | number;
export type Datum = Word | LogoList | LogoArray;

/**
 * A Logo list. Items are stored last first (item i is store[length-1-i]),
 * so the operations recursive Logo code leans on are O(1), as with
 * UCBLogo's linked lists:
 *  - BUTFIRST is a view of the same store, one item shorter;
 *  - FPUT pushes onto the store when this list ends where the store does
 *    (else it copies: someone else already extended it).
 * LPUT and BUTLAST copy, O(n), as in UCBLogo. The store is append-only, so
 * an item keeps its store index in every list that shares it; the reader's
 * bar/backslash marks are keyed by (store, index) for that reason.
 */
export class LogoList implements Iterable<Datum> {
  static readonly EMPTY: LogoList = new LogoList([], 0);
  private restList: LogoList | undefined = undefined;

  private constructor(
    /** Shared and append-only; for this module and the reader's marks. */
    readonly store: Datum[],
    readonly length: number,
  ) {}

  /** A list of `items`, which are copied. */
  static of(items: readonly Datum[]): LogoList {
    return items.length === 0 ? LogoList.EMPTY : LogoList.adopt(items.slice());
  }

  /** A list of `items`, taken over: the caller must not use the array again. */
  static adopt(items: Datum[]): LogoList {
    return items.length === 0 ? LogoList.EMPTY : new LogoList(items.reverse(), items.length);
  }

  /** Item i, counting from 0; undefined out of range. */
  at(i: number): Datum | undefined {
    return i >= 0 && i < this.length ? this.store[this.length - 1 - i] : undefined;
  }

  /**
   * BUTFIRST: the same list each time (so the parser's cache hits when a
   * CASE clause or template body is run again). The empty list's is itself.
   */
  rest(): LogoList {
    if (this.length <= 1) return LogoList.EMPTY;
    return (this.restList ??= new LogoList(this.store, this.length - 1));
  }

  /** FPUT. */
  cons(d: Datum): LogoList {
    const n = this.length;
    if (n === 0) return new LogoList([d], 1);
    if (this.store.length === n) {
      this.store.push(d);
      return new LogoList(this.store, n + 1);
    }
    const s = this.store.slice(0, n);
    s.push(d);
    return new LogoList(s, n + 1);
  }

  /** LPUT: a copy, O(n). */
  snoc(d: Datum): LogoList {
    const s = this.store.slice(0, this.length);
    s.unshift(d);
    return new LogoList(s, this.length + 1);
  }

  /** BUTLAST: a copy, O(n). */
  butLast(): LogoList {
    return this.length <= 1 ? LogoList.EMPTY : new LogoList(this.store.slice(1, this.length), this.length - 1);
  }

  /** The items, first first, in a new array. */
  toArray(): Datum[] {
    return this.store.slice(0, this.length).reverse();
  }

  map<T>(f: (d: Datum, i: number) => T): T[] {
    const out: T[] = new Array<T>(this.length);
    for (let i = 0; i < this.length; i++) out[i] = f(this.store[this.length - 1 - i]!, i);
    return out;
  }

  some(f: (d: Datum) => boolean): boolean {
    for (let i = this.length - 1; i >= 0; i--) if (f(this.store[i]!)) return true;
    return false;
  }

  every(f: (d: Datum) => boolean): boolean {
    for (let i = this.length - 1; i >= 0; i--) if (!f(this.store[i]!)) return false;
    return true;
  }

  [Symbol.iterator](): Iterator<Datum, undefined> {
    const s = this.store;
    let i = this.length;
    return {
      next: (): IteratorResult<Datum, undefined> =>
        i > 0 ? { value: s[--i]!, done: false } : { value: undefined, done: true },
    };
  }

  /** JSON.stringify (tests) sees the items. */
  toJSON(): Datum[] {
    return this.toArray();
  }
}

/** A list of the given items: listOf("a", "b"). */
export function listOf(...items: Datum[]): LogoList {
  return LogoList.adopt(items);
}

export class LogoArray {
  constructor(
    readonly items: Datum[],
    /** The index of the first item: 1 unless written {a b}@0. */
    readonly origin = 1,
  ) {}
}

export function isList(d: Datum): d is LogoList {
  return d instanceof LogoList;
}

export function isArray(d: Datum): d is LogoArray {
  return d instanceof LogoArray;
}

export function isWord(d: Datum): d is Word {
  return typeof d === "string" || typeof d === "number";
}

/**
 * An error shown to the Logo user, worded like UCBLogo's, with its error
 * code from the UCBLogo manual (what ERROR outputs after CATCH "ERROR).
 */
export class LogoError extends Error {
  override name = "LogoError";
  constructor(
    message: string,
    readonly code = 0,
  ) {
    super(message);
  }
}

/** UCBLogo's error codes, for the errors this interpreter raises. */
export const E = {
  OUT_OF_SPACE: 1,
  STACK_OVERFLOW: 2,
  TURTLE_BOUNDS: 3,
  DIDNT_OUTPUT: 5,
  NOT_ENOUGH_INPUTS: 6,
  BAD_INPUT: 7,
  TOO_MUCH_IN_PARENS: 8,
  DONT_SAY: 9,
  PAREN_NOT_FOUND: 10,
  NO_VALUE: 11,
  UNEXPECTED_PAREN: 12,
  DONT_KNOW: 13,
  NO_CATCH: 14,
  THROW_ERROR: 21,
  IS_PRIMITIVE: 22,
  TO_IN_PROC: 23,
  IFTRUE_WITHOUT_TEST: 25,
  UNEXPECTED_BRACKET: 26,
  UNEXPECTED_BRACE: 27,
  MACRO_RETURNED: 29,
  STOP_OUTSIDE_PROC: 31,
  APPLY_BAD: 32,
} as const;

/**
 * The most items (or characters) a primitive builds in one go from a
 * number it's given (ISEQ, RSEQ, ARRAY, FORM's width). One instruction runs
 * to completion, so without a cap a typo like `iseq 1 1e9` would freeze the
 * page before Stop could act. A deviation: UCBLogo has no such cap.
 */
export const MAX_BUILD = 1_000_000;
