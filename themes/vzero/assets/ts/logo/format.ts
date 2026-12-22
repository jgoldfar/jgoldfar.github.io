/** Numbers in words, and the printed forms of Logo data (UCBLogo style). */
import { E, isArray, isList, LogoError, type Datum, type Word } from "./types.ts";

const NUMERIC = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

export function isNumeric(s: string): boolean {
  return NUMERIC.test(s);
}

/** The number a word stands for, or undefined if it isn't numeric. */
export function toNumber(d: Datum): number | undefined {
  if (typeof d === "number") return d;
  if (typeof d !== "string") return undefined;
  // Most numerals in Logo data are plain digits ([[1 2] ...] in a CASE):
  // a quick scan for those before the regex.
  const len = d.length;
  if (len > 0 && len < 16) {
    let i = 0;
    while (i < len && (d.charCodeAt(i) - 48) >>> 0 < 10) i++; // "0".."9"
    if (i === len) return Number(d);
  }
  return NUMERIC.test(d) ? Number(d) : undefined;
}

/**
 * Integers print exactly; other numbers to 15 significant digits, like
 * UCBLogo's "%.15g", so 10/3 prints 3.33333333333333 and 0.1 + 0.2 prints 0.3.
 */
export function formatNumber(n: number): string {
  if (Number.isInteger(n) || !Number.isFinite(n)) return String(n);
  return String(Number(n.toPrecision(15)));
}

export function wordText(w: Word): string {
  return typeof w === "number" ? formatNumber(w) : w;
}

/** PRINT form: a list without its outer brackets. */
export function printForm(d: Datum): string {
  return isList(d) ? d.map(showForm).join(" ") : showForm(d);
}

/**
 * SHOW form (and error messages): lists keep their brackets. An array
 * prints without its origin ({a b}, never {a b}@0), as UCBLogo's does.
 */
export function showForm(d: Datum): string {
  if (isList(d)) return `[${d.map(showForm).join(" ")}]`;
  if (isArray(d)) return `{${d.items.map(showForm).join(" ")}}`;
  return wordText(d);
}

/** UCBLogo's "fd doesn't like ten as input", naming the procedure as called. */
export function badInput(name: string, v: Datum, code: number = E.BAD_INPUT): LogoError {
  return new LogoError(`${name} doesn't like ${showForm(v)} as input`, code);
}
