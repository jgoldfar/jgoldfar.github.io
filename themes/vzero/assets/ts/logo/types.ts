/**
 * Logo data. A word is a string, or a number once arithmetic has produced
 * one (the reader only produces strings; "3" and 3 behave the same). A list
 * is an array, treated as immutable: list identity is the key for the
 * parser's cache, so primitives always build new arrays.
 */
export type Word = string | number;
export type Datum = Word | LogoList;
export type LogoList = readonly Datum[];

export function isList(d: Datum): d is LogoList {
  return Array.isArray(d);
}

/** An error shown to the Logo user, worded like UCBLogo's. */
export class LogoError extends Error {
  override name = "LogoError";
}
