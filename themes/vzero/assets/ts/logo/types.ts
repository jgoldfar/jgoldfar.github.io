/**
 * Logo data. A word is a string, or a number once arithmetic has produced
 * one (the reader only produces strings; "3" and 3 behave the same). A list
 * is an array, treated as immutable: list identity is the key for the
 * parser's cache, so primitives always build new arrays. An array ({a b c}
 * in source) is the one mutable kind of data, and equal only to itself.
 */
export type Word = string | number;
export type Datum = Word | LogoList | LogoArray;
export type LogoList = readonly Datum[];

export class LogoArray {
  constructor(
    readonly items: Datum[],
    /** The index of the first item: 1 unless written {a b}@0. */
    readonly origin = 1,
  ) {}
}

export function isList(d: Datum): d is LogoList {
  return Array.isArray(d);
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
