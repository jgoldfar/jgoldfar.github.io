/**
 * Logo primitives, under their UCBLogo names and abbreviations. The first
 * name given is the primary one (HELP lists the others as aliases), and
 * every primitive needs an entry in assets/logo/help.json (a test checks).
 *
 * Each has input counts (UCBLogo's: `dflt` without parentheses, `min`..`max`
 * inside them) and one of:
 *   fn       returns its output, or nothing (undefined) for a command;
 *   control  works on the interpreter's frames (REPEAT, IF, STOP...) and
 *            must leave exactly one result for its caller, directly or
 *            through a frame it pushes.
 * Inputs arrive evaluated; errors use UCBLogo's wording, naming the
 * primitive as it was called.
 */
import { badInput as bad, printForm, showForm, toNumber, wordText } from "./format.ts";
import { help } from "./help.ts";
import type { Interpreter } from "./interpreter.ts";
import { read } from "./reader.ts";
import { FIRST_SETTABLE, MAX_SCREEN, MIN_SCREEN, PALETTE_SIZE, type Color, type Rgb } from "./turtle.ts";
import type { Contents } from "./workspace.ts";
import { E, isArray, isList, isWord, listOf, LogoArray, LogoError, LogoList, MAX_BUILD, type Datum } from "./types.ts";

type Args = readonly Datum[];
type Fn = (vm: Interpreter, args: Args, name: string) => Datum | void;
type Control = (vm: Interpreter, args: Args, name: string) => void;

export interface Prim {
  readonly min: number;
  readonly dflt: number;
  readonly max: number;
  readonly fn: Fn | null;
  readonly control: Control | null;
}

export const PRIMS = new Map<string, Prim>();
const MANY = Infinity;

function fn(names: string, f: Fn, dflt: number, min = dflt, max = dflt): void {
  const prim: Prim = { min, dflt, max, fn: f, control: null };
  for (const n of names.split(" ")) PRIMS.set(n, prim);
}

function control(names: string, c: Control, dflt: number, min = dflt, max = dflt): void {
  const prim: Prim = { min, dflt, max, fn: null, control: c };
  for (const n of names.split(" ")) PRIMS.set(n, prim);
}

// Input checks ------------------------------------------------------------

function num(name: string, v: Datum): number {
  const n = toNumber(v);
  if (n === undefined) throw bad(name, v);
  return n;
}

function int(name: string, v: Datum): number {
  const n = num(name, v);
  if (!Number.isInteger(n)) throw bad(name, v);
  return n;
}

function list(name: string, v: Datum): LogoList {
  if (!isList(v)) throw bad(name, v);
  return v;
}

function word(name: string, v: Datum): string {
  if (!isWord(v)) throw bad(name, v);
  return wordText(v);
}

function array(name: string, v: Datum): LogoArray {
  if (!isArray(v)) throw bad(name, v);
  return v;
}

function bool(name: string, v: Datum): boolean {
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s === "true") return true;
    if (s === "false") return false;
  }
  throw bad(name, v);
}

/** A list to run: a list as is, a word as a one-word list (as RUN does). */
function runnable(v: Datum, name: string): LogoList {
  if (isArray(v)) throw bad(name, v);
  return isList(v) ? v : listOf(v);
}

const tf = (b: boolean): string => (b ? "true" : "false");
const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (rad: number): number => (rad * 180) / Math.PI;
const lower = (s: string): string => s.toLowerCase();

/**
 * EQUALP: lists element by element, arrays only to themselves, and words
 * as UCBLogo compares them (make conformance): by value if either is a
 * number (one computed, or typed as a numeral in an instruction), else by
 * their text ignoring case. So `1 = 1.0` and `memberp 1 [1.0]` are true,
 * but `equalp "1 "1.0` and `memberp "1.0 [1]` are false: words in a list
 * are words until something does arithmetic with them.
 */
export function equal(a: Datum, b: Datum): boolean {
  if (a === b) return true; // the same word, list or array
  if (isArray(a) || isArray(b)) return false;
  if (isList(a) || isList(b)) {
    if (!isList(a) || !isList(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!equal(a.at(i)!, b.at(i)!)) return false;
    return true;
  }
  if (typeof a === "number" || typeof b === "number") {
    const na = toNumber(a);
    const nb = toNumber(b);
    if (na !== undefined && nb !== undefined) return na === nb;
  }
  return lower(wordText(a)) === lower(wordText(b));
}

// Turtle graphics ---------------------------------------------------------

fn("forward fd", (vm, a, n) => vm.turtle.forward(num(n, a[0]!)), 1);
fn("back bk", (vm, a, n) => vm.turtle.forward(-num(n, a[0]!)), 1);
fn("left lt", (vm, a, n) => vm.turtle.turn(-num(n, a[0]!)), 1);
fn("right rt", (vm, a, n) => vm.turtle.turn(num(n, a[0]!)), 1);
fn("penup pu", (vm) => vm.turtle.setPen(false), 0);
fn("pendown pd", (vm) => vm.turtle.setPen(true), 0);
fn("pendownp pendown?", (vm) => tf(vm.turtle.penDown), 0);
fn("showturtle st", (vm) => vm.turtle.setShown(true), 0);
fn("hideturtle ht", (vm) => vm.turtle.setShown(false), 0);
fn("shownp shown?", (vm) => tf(vm.turtle.shown), 0);
fn("clearscreen cs", (vm) => vm.turtle.clearScreen(), 0);
fn("clean", (vm) => vm.turtle.clean(), 0);
fn("home", (vm) => vm.turtle.home(), 0);
fn("setxy", (vm, a, n) => vm.turtle.moveTo(num(n, a[0]!), num(n, a[1]!)), 2);
fn("setx", (vm, a, n) => vm.turtle.moveTo(num(n, a[0]!), vm.turtle.y), 1);
fn("sety", (vm, a, n) => vm.turtle.moveTo(vm.turtle.x, num(n, a[0]!)), 1);
fn("setheading seth", (vm, a, n) => vm.turtle.setHeading(num(n, a[0]!)), 1);
fn("xcor", (vm) => vm.turtle.x, 0);
fn("ycor", (vm) => vm.turtle.y, 0);
fn("heading", (vm) => vm.turtle.heading, 0);
fn("pos", (vm) => listOf(vm.turtle.x, vm.turtle.y), 0);

function point(name: string, v: Datum): readonly [number, number] {
  const p = list(name, v);
  if (p.length !== 2) throw bad(name, v);
  return [num(name, p.at(0)!), num(name, p.at(1)!)];
}

fn("setpos", (vm, a, n) => vm.turtle.moveTo(...point(n, a[0]!)), 1);
fn("towards", (vm, a, n) => vm.turtle.towards(...point(n, a[0]!)), 1);

// The screen: its edge, size and scrunch.

fn("wrap", (vm) => vm.turtle.setEdge("wrap"), 0);
fn("window", (vm) => vm.turtle.setEdge("window"), 0);
fn("fence", (vm) => vm.turtle.setEdge("fence"), 0);
fn("turtlemode", (vm) => vm.turtle.edge, 0);
fn(
  "setscreensize",
  (vm, a, n) => {
    const v = a[0]!;
    const [w, h] = isList(v) ? point(n, v) : ([num(n, v), num(n, v)] as const);
    if (!(w >= MIN_SCREEN && h >= MIN_SCREEN && w <= MAX_SCREEN && h <= MAX_SCREEN)) throw bad(n, v);
    vm.turtle.setScreen(w, h);
  },
  1,
);
fn("screensize", (vm) => listOf(...vm.turtle.screen), 0);
fn(
  "setscrunch",
  (vm, a, n) => {
    const s = [num(n, a[0]!), num(n, a[1]!)] as const;
    // Positive and not extreme, so the edge (screen / scrunch) stays a sane number of steps.
    s.forEach((x, i) => {
      if (!(x >= 1e-3 && x <= 1e3)) throw bad(n, a[i]!);
    });
    vm.turtle.setScrunch(...s);
  },
  2,
);
fn("scrunch", (vm) => listOf(...vm.turtle.scrunch), 0);

// Pen and colour: a colour is a palette index or [red green blue], 0-100.

function rgb(name: string, v: Datum): Rgb {
  const l = list(name, v);
  if (l.length !== 3) throw bad(name, v);
  const c = [num(name, l.at(0)!), num(name, l.at(1)!), num(name, l.at(2)!)] as const;
  if (c.some((x) => !(x >= 0 && x <= 100))) throw bad(name, v);
  return c;
}

function paletteIndex(name: string, v: Datum, min = 0): number {
  const i = int(name, v);
  if (i < min || i >= PALETTE_SIZE) throw bad(name, v);
  return i;
}

const color = (name: string, v: Datum): Color => (isList(v) ? rgb(name, v) : paletteIndex(name, v));
const colorDatum = (c: Color): Datum => (typeof c === "number" ? c : listOf(...c));

/**
 * SETPENSIZE: a width, or [width height]; not negative. The pen is round,
 * so only the width counts: PENSIZE then outputs [width width], as UCBLogo.
 */
function penSize(name: string, v: Datum): readonly [number, number] {
  const [w, h] = isList(v) ? point(name, v) : ([num(name, v), num(name, v)] as const);
  if (!(w >= 0 && h >= 0 && w < Infinity && h < Infinity)) throw bad(name, v);
  return [w, w];
}

fn("setpencolor setpc", (vm, a, n) => vm.turtle.setPenColor(color(n, a[0]!)), 1);
fn("pencolor pc", (vm) => colorDatum(vm.turtle.penColor), 0);
fn("setpensize", (vm, a, n) => vm.turtle.setPenSize(...penSize(n, a[0]!)), 1);
fn("pensize", (vm) => listOf(...vm.turtle.penSize), 0);
fn("penpaint ppt", (vm) => vm.turtle.setMode("paint"), 0);
fn("penerase pe", (vm) => vm.turtle.setMode("erase"), 0);
fn("penreverse px", (vm) => vm.turtle.setMode("reverse"), 0);
fn("penmode", (vm) => vm.turtle.mode, 0);
fn("setbackground setbg", (vm, a, n) => vm.turtle.setBackground(color(n, a[0]!)), 1);
fn("background bg", (vm) => colorDatum(vm.turtle.background), 0);
fn("setpalette", (vm, a, n) => vm.turtle.setPalette(paletteIndex(n, a[0]!, FIRST_SETTABLE), rgb(n, a[1]!)), 2);
fn("palette", (vm, a, n) => listOf(...vm.turtle.rgb(paletteIndex(n, a[0]!))), 1);
fn("fill", (vm) => vm.turtle.fill(), 0);
// FILLED: runs the instructions, then fills the polygon through every point
// the turtle visited (pen up or down) behind what they drew.
control(
  "filled",
  (vm, a, n) => {
    const c = color(n, a[0]!);
    const body = runnable(a[1]!, n);
    let started = false;
    vm.loop(n, () => {
      if (!started) {
        started = true;
        vm.turtle.beginFilled();
        return { run: body, expr: false };
      }
      vm.turtle.endFilled(c);
      return null;
    });
  },
  2,
);
fn("label", (vm, a) => vm.turtle.label(printForm(a[0]!)), 1);
fn(
  "arc",
  (vm, a, n) => {
    const angle = num(n, a[0]!);
    const radius = num(n, a[1]!);
    if (!Number.isFinite(angle)) throw bad(n, a[0]!);
    if (!Number.isFinite(radius)) throw bad(n, a[1]!);
    vm.turtle.arc(angle, radius);
  },
  2,
);

// Output --------------------------------------------------------------------

fn("print pr", (vm, a) => vm.print(a.map(printForm).join(" ")), 1, 0, MANY);
fn("show", (vm, a) => vm.print(a.map(showForm).join(" ")), 1, 0, MANY);
fn("type", (vm, a) => vm.type(a.map(printForm).join("")), 1, 0, MANY);

// Arithmetic --------------------------------------------------------------

fn("sum", (_, a, n) => a.reduce<number>((s, v) => s + num(n, v), 0), 2, 0, MANY);
fn("difference", (_, a, n) => num(n, a[0]!) - num(n, a[1]!), 2);
fn("product", (_, a, n) => a.reduce<number>((p, v) => p * num(n, v), 1), 2, 0, MANY);
fn(
  "quotient",
  (_, a, n) => {
    const x = a.length === 1 ? 1 : num(n, a[0]!);
    const divisor = a[a.length - 1]!;
    const y = num(n, divisor);
    if (y === 0) throw bad(n, divisor);
    return x / y;
  },
  2, 1, 2,
);
fn(
  "remainder",
  (_, a, n) => {
    const y = int(n, a[1]!);
    if (y === 0) throw bad(n, a[1]!);
    return int(n, a[0]!) % y; // sign of the dividend
  },
  2,
);
fn(
  "modulo",
  (_, a, n) => {
    const y = int(n, a[1]!);
    if (y === 0) throw bad(n, a[1]!);
    return ((int(n, a[0]!) % y) + y) % y; // sign of the divisor
  },
  2,
);
fn("minus", (_, a, n) => -num(n, a[0]!), 1);
fn("abs", (_, a, n) => Math.abs(num(n, a[0]!)), 1);
fn("int", (_, a, n) => Math.trunc(num(n, a[0]!)), 1);
fn(
  "round",
  (_, a, n) => {
    const x = num(n, a[0]!);
    return Math.sign(x) * Math.round(Math.abs(x)); // halves away from zero, like C
  },
  1,
);
fn(
  "sqrt",
  (_, a, n) => {
    const x = num(n, a[0]!);
    if (x < 0) throw bad(n, a[0]!);
    return Math.sqrt(x);
  },
  1,
);
fn(
  "power",
  (_, a, n) => {
    const r = num(n, a[0]!) ** num(n, a[1]!);
    if (Number.isNaN(r)) throw bad(n, a[1]!);
    return r;
  },
  2,
);
fn("exp", (_, a, n) => Math.exp(num(n, a[0]!)), 1);
for (const [name, f] of [["ln", Math.log], ["log10", Math.log10]] as const) {
  fn(
    name,
    (_, a, n) => {
      const x = num(n, a[0]!);
      if (x <= 0) throw bad(n, a[0]!);
      return f(x);
    },
    1,
  );
}
fn("sin", (_, a, n) => Math.sin(rad(num(n, a[0]!))), 1);
fn("cos", (_, a, n) => Math.cos(rad(num(n, a[0]!))), 1);
fn(
  "arctan",
  (_, a, n) =>
    a.length === 2 ? deg(Math.atan2(num(n, a[1]!), num(n, a[0]!))) : deg(Math.atan(num(n, a[0]!))),
  1, 1, 2,
);
/**
 * RANDOM and PICK's numbers: mulberry32, a small seedable generator, so
 * RERANDOM can make them repeat (Math.random can't be seeded).
 */
let seed = (Math.random() * 2 ** 32) >>> 0;
function random(): number {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}

fn(
  "random",
  (_, a, n) => {
    if (a.length === 2) {
      const lo = int(n, a[0]!);
      const hi = int(n, a[1]!);
      if (hi < lo) throw bad(n, a[1]!);
      return lo + Math.floor(random() * (hi - lo + 1));
    }
    const k = int(n, a[0]!);
    if (k <= 0) throw bad(n, a[0]!);
    return Math.floor(random() * k);
  },
  1, 1, 2,
);
fn(
  "rerandom",
  (_, a, n) => {
    seed = a.length > 0 ? int(n, a[0]!) >>> 0 : 0;
  },
  0, 0, 1,
);
fn("radsin", (_, a, n) => Math.sin(num(n, a[0]!)), 1);
fn("radcos", (_, a, n) => Math.cos(num(n, a[0]!)), 1);
fn(
  "radarctan",
  (_, a, n) => (a.length === 2 ? Math.atan2(num(n, a[1]!), num(n, a[0]!)) : Math.atan(num(n, a[0]!))),
  1, 1, 2,
);

/**
 * Bitwise operations work on 32-bit integers (JavaScript's), a deviation:
 * UCBLogo uses the C long of its platform, usually 64 bits.
 */
function bits(name: string, v: Datum): number {
  const k = int(name, v);
  if (k < -(2 ** 31) || k >= 2 ** 32) throw bad(name, v);
  return k | 0;
}
fn("bitand", (_, a, n) => a.reduce<number>((r, v) => r & bits(n, v), -1), 2, 1, MANY);
fn("bitor", (_, a, n) => a.reduce<number>((r, v) => r | bits(n, v), 0), 2, 1, MANY);
fn("bitxor", (_, a, n) => a.reduce<number>((r, v) => r ^ bits(n, v), 0), 2, 1, MANY);
fn("bitnot", (_, a, n) => ~bits(n, a[0]!), 1);
function shift(name: string, a: readonly Datum[], logical: boolean): number {
  const x = bits(name, a[0]!);
  const s = int(name, a[1]!);
  if (s >= 32 || s <= -32) return s > 0 || logical || x >= 0 ? 0 : -1;
  if (s >= 0) return x << s;
  return logical ? (x >>> -s) | 0 : x >> -s;
}
fn("ashift", (_, a, n) => shift(n, a, false), 2);
fn("lshift", (_, a, n) => shift(n, a, true), 2);
fn(
  "iseq",
  (_, a, n) => {
    const from = int(n, a[0]!);
    const to = int(n, a[1]!);
    // Past 2^53, i + 1 === i and the loop below would never end.
    if (!Number.isSafeInteger(from)) throw bad(n, a[0]!);
    if (!Number.isSafeInteger(to) || Math.abs(to - from) >= MAX_BUILD) throw bad(n, a[1]!);
    const step = to >= from ? 1 : -1;
    const out: Datum[] = [];
    for (let i = from; step > 0 ? i <= to : i >= to; i += step) out.push(i);
    return LogoList.adopt(out);
  },
  2,
);
fn(
  "rseq",
  (_, a, n) => {
    const from = num(n, a[0]!);
    const to = num(n, a[1]!);
    const k = int(n, a[2]!);
    if (k < 1 || k > MAX_BUILD) throw bad(n, a[2]!);
    if (k === 1) return listOf(from);
    return LogoList.adopt(Array.from({ length: k }, (_, i) => from + ((to - from) * i) / (k - 1)));
  },
  3,
);
fn(
  "form",
  (_, a, n) => {
    const width = int(n, a[1]!);
    if (width > MAX_BUILD) throw bad(n, a[1]!);
    const places = int(n, a[2]!);
    if (places < 0 || places > 100) throw bad(n, a[2]!);
    return num(n, a[0]!).toFixed(places).padStart(width);
  },
  3,
);

// Predicates and logic ----------------------------------------------------

fn("equalp equal?", (_, a) => tf(equal(a[0]!, a[1]!)), 2);
fn("notequalp notequal?", (_, a) => tf(!equal(a[0]!, a[1]!)), 2);
fn("lessp less?", (_, a, n) => tf(num(n, a[0]!) < num(n, a[1]!)), 2);
fn("greaterp greater?", (_, a, n) => tf(num(n, a[0]!) > num(n, a[1]!)), 2);
fn("lessequalp lessequal?", (_, a, n) => tf(num(n, a[0]!) <= num(n, a[1]!)), 2);
fn("greaterequalp greaterequal?", (_, a, n) => tf(num(n, a[0]!) >= num(n, a[1]!)), 2);
fn("numberp number?", (_, a) => tf(toNumber(a[0]!) !== undefined), 1);
fn("wordp word?", (_, a) => tf(isWord(a[0]!)), 1);
fn("listp list?", (_, a) => tf(isList(a[0]!)), 1);
fn("arrayp array?", (_, a) => tf(isArray(a[0]!)), 1);
fn(
  "emptyp empty?",
  (_, a) => {
    const v = a[0]!;
    // UCBLogo: the empty word or the empty list; an array never is.
    return tf(isList(v) ? v.length === 0 : isWord(v) && wordText(v) === "");
  },
  1,
);
fn(
  "memberp member?",
  (_, a) => {
    const x = a[0]!;
    const c = a[1]!;
    if (isList(c)) return tf(c.some((y) => equal(x, y)));
    if (isArray(c)) return tf(c.items.some((y) => equal(x, y)));
    if (!isWord(x)) return "false";
    const ch = lower(wordText(x));
    return tf(ch.length === 1 && lower(wordText(c)).includes(ch));
  },
  2,
);
fn(
  "substringp substring?",
  (_, a) => {
    const [x, y] = [a[0]!, a[1]!];
    return tf(isWord(x) && isWord(y) && lower(wordText(y)).includes(lower(wordText(x))));
  },
  2,
);
fn("beforep before?", (_, a, n) => tf(lower(word(n, a[0]!)) < lower(word(n, a[1]!))), 2);
// Every input is checked (UCBLogo's AND and OR aren't short-circuit).
fn("and", (_, a, n) => tf(a.map((v) => bool(n, v)).every(Boolean)), 2, 0, MANY);
fn("or", (_, a, n) => tf(a.map((v) => bool(n, v)).some(Boolean)), 2, 0, MANY);
fn("not", (_, a, n) => tf(!bool(n, a[0]!)), 1);

// Words and lists -----------------------------------------------------------

/** Applies `onList` or `onWord` (the word as text); empty input is an error. */
function part(name: string, v: Datum, onList: (l: LogoList) => Datum, onWord: (s: string) => Datum): Datum {
  if (isList(v)) {
    if (v.length === 0) throw bad(name, v);
    return onList(v);
  }
  const s = word(name, v);
  if (s === "") throw bad(name, v);
  return onWord(s);
}

const first = (n: string, v: Datum): Datum => part(n, v, (l) => l.at(0)!, (s) => s[0]!);
const butfirst = (n: string, v: Datum): Datum => part(n, v, (l) => l.rest(), (s) => s.slice(1));

fn("first", (_, a, n) => first(n, a[0]!), 1);
fn("butfirst bf", (_, a, n) => butfirst(n, a[0]!), 1);
fn("last", (_, a, n) => part(n, a[0]!, (l) => l.at(l.length - 1)!, (s) => s[s.length - 1]!), 1);
fn("butlast bl", (_, a, n) => part(n, a[0]!, (l) => l.butLast(), (s) => s.slice(0, -1)), 1);
fn("firsts", (_, a, n) => LogoList.adopt(list(n, a[0]!).map((v) => first(n, v))), 1);
fn("butfirsts bfs", (_, a, n) => LogoList.adopt(list(n, a[0]!).map((v) => butfirst(n, v))), 1);
fn(
  "item",
  (_, a, n) => {
    const i = int(n, a[0]!);
    const v = a[1]!;
    let it: Datum | undefined;
    if (isArray(v)) it = v.items[i - v.origin];
    else if (isList(v)) it = v.at(i - 1);
    else it = i >= 1 ? wordText(v)[i - 1] : undefined;
    if (it === undefined) throw bad(n, a[0]!);
    return it;
  },
  2,
);
fn(
  "count",
  (_, a) => {
    const v = a[0]!;
    return isList(v) ? v.length : isArray(v) ? v.items.length : wordText(v).length;
  },
  1,
);
/**
 * FPUT and LPUT: a list with one more member, or (UCBLogo) on a word, the
 * word with one more character, which the first input must be.
 */
function oneChar(name: string, v: Datum): string {
  const s = word(name, v);
  if (s.length !== 1) throw bad(name, v);
  return s;
}
fn("fput", (_, a, n) => {
  const b = a[1]!;
  if (isList(b)) return b.cons(a[0]!);
  const w = word(n, b);
  // UCBLogo names the word it couldn't put a letter into, not the letter.
  const c = isList(a[0]!) ? "" : word(n, a[0]!);
  if (c.length !== 1) throw bad(n, b);
  return c + w;
}, 2);
fn("lput", (_, a, n) => {
  const b = a[1]!;
  return isList(b) ? b.snoc(a[0]!) : word(n, b) + oneChar(n, a[0]!);
}, 2);

fn("list", (_, a) => LogoList.of(a), 2, 0, MANY);
fn(
  "sentence se",
  (_, a) => {
    // SE of one list and words is common (se :l "x); the list's items are
    // all that's copied, and lists stay shared as in UCBLogo.
    const out: Datum[] = [];
    for (const v of a) {
      if (isList(v)) for (const x of v) out.push(x);
      else out.push(v);
    }
    return LogoList.adopt(out);
  },
  2, 0, MANY,
);
fn("word", (_, a, n) => a.map((v) => word(n, v)).join(""), 2, 0, MANY);
fn(
  "combine",
  (_, a, n) => {
    const b = a[1]!;
    return isList(b) ? b.cons(a[0]!) : word(n, a[0]!) + word(n, b);
  },
  2,
);
fn(
  "reverse",
  (_, a, n) => {
    const v = a[0]!;
    return isList(v) ? LogoList.adopt(v.toArray().reverse()) : [...word(n, v)].reverse().join("");
  },
  1,
);
fn(
  "member",
  (_, a, n) => {
    const [x, c] = [a[0]!, a[1]!];
    if (isList(c)) {
      let rest = c; // BUTFIRSTs share c's items: O(n), no copy
      while (rest.length > 0 && !equal(x, rest.at(0)!)) rest = rest.rest();
      return rest;
    }
    const s = word(n, c);
    const i = isWord(x) ? lower(s).indexOf(lower(wordText(x))) : -1;
    return i < 0 ? "" : s.slice(i);
  },
  2,
);
fn(
  "remove",
  (_, a, n) => {
    const [x, c] = [a[0]!, a[1]!];
    if (isList(c)) return LogoList.adopt(c.toArray().filter((y) => !equal(x, y)));
    return [...word(n, c)].filter((ch) => !equal(x, ch)).join("");
  },
  2,
);
/**
 * REMDUP: of equal members, the rightmost stays. Words are kept by a key
 * that's equal exactly when EQUALP is (the number, else the lowercase
 * text: a numeric word only ever equals another numeric one), so words
 * are O(n); lists and arrays are compared with EQUALP against the lists
 * and arrays (and NaN, equal to nothing) kept so far.
 */
/** REMDUP, by EQUALP's rules (see equal), without comparing every pair of words. */
function remdup<T extends Datum>(xs: readonly T[]): T[] {
  const texts = new Set<string>(); // words kept, lowercase
  const wordValues = new Set<number>(); // the values of numeric words kept
  const numbers = new Set<number>(); // numbers kept
  const others: Datum[] = [];
  const kept: T[] = [];
  for (let i = xs.length - 1; i >= 0; i--) {
    const x = xs[i]!;
    if (typeof x === "number" && !Number.isNaN(x)) {
      if (numbers.has(x) || wordValues.has(x)) continue;
      numbers.add(x);
    } else if (typeof x === "string") {
      const text = lower(x);
      const v = toNumber(x);
      if (texts.has(text) || (v !== undefined && numbers.has(v))) continue;
      texts.add(text);
      if (v !== undefined) wordValues.add(v);
    } else {
      if (others.some((y) => equal(x, y))) continue;
      others.push(x);
    }
    kept.push(x);
  }
  return kept.reverse();
}

fn(
  "remdup",
  (_, a, n) => {
    const v = a[0]!;
    return isList(v) ? LogoList.adopt(remdup(v.toArray())) : remdup([...word(n, v)]).join("");
  },
  1,
);
fn(
  "pick",
  (_, a, n) => {
    const v = a[0]!;
    const items: readonly Datum[] = isList(v) ? v.toArray() : [...word(n, v)];
    if (items.length === 0) throw bad(n, v);
    return items[Math.floor(random() * items.length)]!;
  },
  1,
);
fn("lowercase", (_, a, n) => lower(word(n, a[0]!)), 1);
fn("uppercase", (_, a, n) => word(n, a[0]!).toUpperCase(), 1);
fn(
  "ascii",
  (_, a, n) => {
    const s = word(n, a[0]!);
    if (s.length !== 1) throw bad(n, a[0]!);
    return s.charCodeAt(0);
  },
  1,
);
fn(
  "char",
  (_, a, n) => {
    const c = int(n, a[0]!);
    if (c < 0 || c > 0xffff) throw bad(n, a[0]!);
    return String.fromCharCode(c);
  },
  1,
);
fn("quoted", (_, a, n) => (isList(a[0]!) ? a[0]! : `"${word(n, a[0]!)}`), 1);
fn("gensym", (vm) => vm.gensym(), 0);
fn("parse", (_, a, n) => read(word(n, a[0]!)), 1);

// Arrays --------------------------------------------------------------------

fn(
  "array",
  (_, a, n) => {
    const size = int(n, a[0]!);
    if (size < 0 || size > MAX_BUILD) throw bad(n, a[0]!);
    return new LogoArray(Array.from({ length: size }, () => LogoList.EMPTY), a.length > 1 ? int(n, a[1]!) : 1);
  },
  1, 1, 2,
);
fn("listtoarray", (_, a, n) => new LogoArray(list(n, a[0]!).toArray(), a.length > 1 ? int(n, a[1]!) : 1), 1, 1, 2);
fn("arraytolist", (_, a, n) => LogoList.of(array(n, a[0]!).items), 1);

/**
 * Whether `arr` can be reached from `v`. SETITEM is the only way to change
 * an array, so refusing such a value there means no data is ever circular
 * (SHOW and EQUALP would never finish). Each list and array is searched
 * once, as lists can share parts: `make "x list :x :x` thirty times is a
 * billion items to SHOW but only thirty lists here.
 */
function contains(v: Datum, arr: LogoArray): boolean {
  const seen = new Set<object>();
  const todo: Datum[] = [v];
  for (let d = todo.pop(); d !== undefined; d = todo.pop()) {
    if (d === arr) return true;
    if (isWord(d) || seen.has(d)) continue;
    seen.add(d);
    for (const x of isList(d) ? d : d.items) if (!isWord(x)) todo.push(x);
  }
  return false;
}

fn(
  "setitem",
  (_, a, n) => {
    const i = int(n, a[0]!);
    const arr = array(n, a[1]!);
    const k = i - arr.origin;
    if (k < 0 || k >= arr.items.length) throw bad(n, a[0]!);
    // UCBLogo: "ensures that the resulting array is not circular".
    if (contains(a[2]!, arr)) throw bad(n, a[2]!);
    arr.items[k] = a[2]!;
  },
  3,
);

/** MDARRAY [2 3]: an array of 2 arrays of 3 items, each array with `origin`. */
fn(
  "mdarray",
  (_, a, n) => {
    const sizes = list(n, a[0]!).map((v) => int(n, v));
    const origin = a.length > 1 ? int(n, a[1]!) : 1;
    let total = 1;
    for (const s of sizes) {
      if (s < 0) throw bad(n, a[0]!);
      total *= Math.max(s, 1);
    }
    if (sizes.length === 0 || total > MAX_BUILD) throw bad(n, a[0]!);
    const build = (d: number): Datum =>
      d === sizes.length ? LogoList.EMPTY : new LogoArray(Array.from({ length: sizes[d]! }, () => build(d + 1)), origin);
    return build(0);
  },
  1, 1, 2,
);

/** The arrays an index list goes through, and the last index's slot in the last. */
function mdPath(name: string, indexes: Datum, v: Datum): { arrays: LogoArray[]; k: number } {
  const ix = list(name, indexes);
  if (ix.length === 0) throw bad(name, indexes);
  const arrays: LogoArray[] = [];
  let d = v;
  for (let j = 0; ; j++) {
    const arr = array(name, d);
    arrays.push(arr);
    const k = int(name, ix.at(j)!) - arr.origin;
    if (k < 0 || k >= arr.items.length) throw bad(name, indexes);
    if (j === ix.length - 1) return { arrays, k };
    d = arr.items[k]!;
  }
}

fn(
  "mditem",
  (_, a, n) => {
    const { arrays, k } = mdPath(n, a[0]!, a[1]!);
    return arrays[arrays.length - 1]!.items[k]!;
  },
  2,
);
fn(
  "mdsetitem",
  (_, a, n) => {
    const { arrays, k } = mdPath(n, a[0]!, a[1]!);
    // No array on the way may end up inside itself (as for SETITEM).
    if (arrays.some((arr) => contains(a[2]!, arr))) throw bad(n, a[2]!);
    arrays[arrays.length - 1]!.items[k] = a[2]!;
  },
  3,
);

// Variables -----------------------------------------------------------------

const varName = (n: string, v: Datum): string => lower(word(n, v));

fn("make", (vm, a, n) => vm.setVar(varName(n, a[0]!), a[1]!), 2);
fn("name", (vm, a, n) => vm.setVar(varName(n, a[1]!), a[0]!), 2);
fn("thing", (vm, a, n) => vm.lookup(varName(n, a[0]!)), 1);
fn(
  "local",
  (vm, a, n) => {
    for (const v of a) {
      for (const name of isList(v) ? v : [v]) vm.declareLocal(varName(n, name));
    }
  },
  1, 1, MANY,
);
fn(
  "localmake",
  (vm, a, n) => {
    const name = varName(n, a[0]!);
    vm.declareLocal(name);
    vm.setVar(name, a[1]!);
  },
  2,
);
fn("namep name?", (vm, a, n) => tf(vm.hasValue(varName(n, a[0]!))), 1);

/** PUSH, POP, QUEUE, DEQUEUE: a list kept in a variable, named by the input. */
function stack(vm: Interpreter, n: string, v: Datum): [string, LogoList] {
  const name = varName(n, v);
  return [name, list(n, vm.lookup(name))];
}
fn("push", (vm, a, n) => {
  const [name, s] = stack(vm, n, a[0]!);
  vm.setVar(name, s.cons(a[1]!));
}, 2);
fn("queue", (vm, a, n) => {
  const [name, s] = stack(vm, n, a[0]!);
  vm.setVar(name, s.snoc(a[1]!));
}, 2);
for (const op of ["pop", "dequeue"]) {
  fn(op, (vm, a, n) => {
    const [name, s] = stack(vm, n, a[0]!);
    if (s.length === 0) throw bad(n, a[0]!);
    vm.setVar(name, s.rest());
    return s.at(0)!;
  }, 1);
}

// Control -------------------------------------------------------------------

function count(name: string, v: Datum): number {
  const k = int(name, v);
  if (k < 0) throw bad(name, v);
  return k;
}

control("repeat", (vm, a, n) => vm.repeat(count(n, a[0]!), list(n, a[1]!)), 2);
control("forever", (vm, a, n) => vm.repeat(Infinity, list(n, a[0]!)), 1);
fn("repcount", (vm) => vm.repcount(), 0);
control(
  "if",
  (vm, a, n) => {
    // (if cond [then] [else]) is UCBLogo's three-input form of IFELSE.
    const body = bool(n, a[0]!) ? a[1]! : a[2];
    if (body === undefined) vm.nothing(n);
    else vm.runList(list(n, body), n);
  },
  2, 2, 3,
);
control("ifelse", (vm, a, n) => vm.runList(list(n, bool(n, a[0]!) ? a[1]! : a[2]!), n), 3);
fn("test", (vm, a, n) => vm.setTest(bool(n, a[0]!)), 1);
for (const [names, when] of [["iftrue ift", true], ["iffalse iff", false]] as const) {
  control(
    names,
    (vm, a, n) => {
      if (vm.getTest(n) === when) vm.runList(list(n, a[0]!), n);
      else vm.nothing(n);
    },
    1,
  );
}
control("run", (vm, a, n) => vm.runList(runnable(a[0]!, n), n), 1);
control("runresult", (vm, a, n) => vm.runResult(runnable(a[0]!, n)), 1);
// A word is read as a typed line first: runparse "|fd 10| is [fd 10].
fn("runparse", (vm, a, n) => vm.runparse(isList(a[0]!) ? a[0]! : read(word(n, a[0]!))), 1);
fn("ignore", () => undefined, 1);
control("stop", (vm) => vm.stopProcedure(), 0);
control("output op", (vm, a) => vm.output(a[0]!), 1);
// An input with no value is handled in the interpreter's call(): it stops.
control(".maybeoutput", (vm, a, n) => vm.output(a[0]!, n), 1);
control("catch", (vm, a, n) => vm.catchList(word(n, a[0]!), list(n, a[1]!)), 2);
// THROW leaves no result of its own: it unwinds to the CATCH, which outputs.
control("throw", (vm, a, n) => vm.throwTag(word(n, a[0]!), a[1]), 1, 1, 2);
fn("error", (vm) => vm.takeError(), 0);
fn(
  "wait",
  (vm, a, n) => {
    const t = num(n, a[0]!);
    if (t < 0) throw bad(n, a[0]!);
    vm.emit({ t: "wait", ms: (t * 1000) / 60 }); // UCBLogo counts 60ths of a second
  },
  1,
);
fn("bye", (vm) => vm.host.bye(), 0);

/**
 * WHILE and friends. The condition is a list (or word) run for TRUE or
 * FALSE before (WHILE, UNTIL) or after (DO.WHILE, DO.UNTIL) each run of the
 * body; UNTIL forms stop on TRUE.
 */
function conditional(names: string, bodyFirst: boolean, stopOn: boolean): void {
  control(
    names,
    (vm, a, n) => {
      const body = list(n, bodyFirst ? a[0]! : a[1]!);
      const cond = runnable(bodyFirst ? a[1]! : a[0]!, n);
      let testing = false;
      let started = false;
      vm.loop(n, (got) => {
        if (testing) {
          if (got === undefined) throw vm.noValue(n);
          if (bool(n, got) === stopOn) return null;
          testing = false;
          return { run: body, expr: false };
        }
        if (bodyFirst && !started) {
          started = true;
          return { run: body, expr: false };
        }
        testing = true;
        return { run: cond, expr: true };
      });
    },
    2,
  );
}
conditional("while", false, false);
conditional("until", false, true);
conditional("do.while", true, false);
conditional("do.until", true, true);

/**
 * FOR [var start limit step] body. Start, limit and step are numbers, or
 * words or lists run for a number; the step defaults to 1 or -1, towards
 * the limit. The variable is local to the loop.
 */
control(
  "for",
  (vm, a, n) => {
    const ctl = list(n, a[0]!);
    const body = list(n, a[1]!);
    if (ctl.length < 3 || ctl.length > 4) throw bad(n, ctl);
    const name = varName(n, ctl.at(0)!);
    const members = ctl.rest();
    const vals: number[] = [];
    let awaiting = false;
    let v = 0;
    let limit = 0;
    let step = 0;
    vm.loop(
      n,
      (got) => {
        if (vals.length < members.length) {
          if (awaiting) {
            if (got === undefined) throw vm.noValue(n);
            vals.push(num(n, got));
          }
          while (vals.length < members.length) {
            const m = members.at(vals.length)!;
            const x = toNumber(m);
            if (x === undefined) {
              awaiting = true;
              return { run: runnable(m, n), expr: true };
            }
            vals.push(x);
          }
          v = vals[0]!;
          limit = vals[1]!;
          step = vals[2] ?? (limit >= v ? 1 : -1);
        } else {
          v += step;
        }
        if (step >= 0 ? v > limit : v < limit) return null;
        vm.setLoopVar(name, v);
        return { run: body, expr: false };
      },
      true,
    );
  },
  2,
);

const isElse = (d: Datum | undefined): boolean => d !== undefined && isWord(d) && lower(wordText(d)) === "else";

/**
 * CASE value [[[values] instructions...] ... [else instructions...]]: runs
 * (or outputs the value of) the first clause listing the value.
 */
control(
  "case",
  (vm, a, n) => {
    for (const c of list(n, a[1]!)) {
      const clause = list(n, c);
      const head = clause.at(0);
      if (isElse(head) || (head !== undefined && isList(head) && head.some((x) => equal(a[0]!, x)))) {
        vm.runList(clause.rest(), n);
        return;
      }
    }
    vm.nothing(n);
  },
  2,
);

/** COND [[[condition] instructions...] ... [else instructions...]]. */
control(
  "cond",
  (vm, a, n) => {
    const clauses = list(n, a[0]!).map((c) => list(n, c));
    let k = -1;
    vm.loop(n, (got) => {
      if (k >= 0) {
        if (got === undefined) throw vm.noValue(n);
        if (bool(n, got)) return { tail: clauses[k]!.rest() };
      }
      const clause = clauses[++k];
      if (clause === undefined) return null;
      const head = clause.at(0);
      if (head === undefined) throw bad(n, clause);
      if (isElse(head)) return { tail: clause.rest() };
      return { run: runnable(head, n), expr: true };
    });
  },
  1,
);

control("apply", (vm, a, n) => vm.apply(a[0]!, list(n, a[1]!).toArray(), n), 2);
control("invoke", (vm, a, n) => vm.apply(a[0]!, a.slice(1), n), 2, 1, MANY);
fn("?", (vm, a, n) => vm.slot(a.length > 0 ? int(n, a[0]!) : 1), 0, 0, 1);

// Templates over data -------------------------------------------------------
//
// Each runs as a loop whose driver applies the template once per member
// (LoopStep "apply"), so a template that draws animates, Stop works, and
// templates can be procedure names, [[x] ...] or [? ...] as for APPLY.

interface Members {
  readonly items: readonly Datum[];
  readonly word: boolean;
  /** ?REST: what follows member k (a list or a word, like the data). */
  restAt(k: number): Datum;
}

/** A data input: a list's members or a word's characters. */
function members(name: string, v: Datum): Members {
  if (isList(v)) {
    // The rests are BUTFIRSTs, which share the list: O(1) each.
    const items: Datum[] = [];
    const rests: LogoList[] = [];
    for (let c = v; c.length > 0; ) {
      items.push(c.at(0)!);
      c = c.rest();
      rests.push(c);
    }
    return { items, word: false, restAt: (k) => rests[k]! };
  }
  const s = word(name, v);
  return { items: s.split(""), word: true, restAt: (k) => s.slice(k + 1) };
}

/** Several data inputs (MAP, FOREACH), which must be the same length. */
function parallel(name: string, inputs: readonly Datum[]): { readonly data: Members[]; readonly len: number } {
  const data = inputs.map((d) => members(name, d));
  const len = data[0]!.items.length;
  data.forEach((d, j) => {
    if (d.items.length !== len) throw bad(name, inputs[j]!);
  });
  return { data, len };
}

const dontSay = (v: Datum): LogoError => new LogoError(`You don't say what to do with ${showForm(v)}`, E.DONT_SAY);

for (const [names, se] of [["map", false], ["map.se", true]] as const) {
  control(
    names,
    (vm, a, n) => {
      const template = a[0]!;
      const { data, len } = parallel(n, a.slice(1));
      const out: Datum[] = [];
      let i = 0;
      vm.loop(n, (got) => {
        if (i > 0) {
          if (got === undefined) throw vm.noValue(n);
          if (se && isList(got)) for (const x of got) out.push(x);
          else out.push(got);
        }
        if (i < len) {
          const k = i++;
          return { apply: template, args: data.map((d) => d.items[k]!), index: i, rests: data.map((d) => d.restAt(k)) };
        }
        // MAP of a word outputs a word (UCBLogo); MAP.SE always a list.
        if (!se && data[0]!.word) return { result: out.map((v) => word(n, v)).join("") };
        return { result: LogoList.adopt(out) };
      });
    },
    2, 2, MANY,
  );
}

for (const [names, firstOnly] of [["filter", false], ["find", true]] as const) {
  control(
    names,
    (vm, a, n) => {
      const template = a[0]!;
      const data = members(n, a[1]!);
      const { items } = data;
      const out: Datum[] = [];
      let i = 0;
      vm.loop(n, (got) => {
        if (i > 0) {
          if (got === undefined) throw vm.noValue(n);
          if (bool(n, got)) {
            if (firstOnly) return { result: items[i - 1]! };
            out.push(items[i - 1]!);
          }
        }
        if (i < items.length) {
          i++;
          return { apply: template, args: [items[i - 1]!], index: i, rests: [data.restAt(i - 1)] };
        }
        if (firstOnly) return { result: LogoList.EMPTY };
        return { result: data.word ? out.join("") : LogoList.adopt(out) };
      });
    },
    2,
  );
}

/** REDUCE: from the right, (t a (t b (t c d))), as UCBLogo's manual has it. */
control(
  "reduce",
  (vm, a, n) => {
    const template = a[0]!;
    const { items } = members(n, a[1]!);
    if (items.length === 0) throw bad(n, a[1]!);
    let k = items.length - 1;
    let acc = items[k]!;
    let started = false;
    vm.loop(n, (got) => {
      if (started) {
        if (got === undefined) throw vm.noValue(n);
        acc = got;
      }
      started = true;
      if (k === 0) return { result: acc };
      k--;
      return { apply: template, args: [items[k]!, acc], index: 0 };
    });
  },
  2,
);

control(
  "foreach",
  (vm, a, n) => {
    const template = a[a.length - 1]!;
    const { data, len } = parallel(n, a.slice(0, -1));
    let i = 0;
    vm.loop(n, (got) => {
      if (got !== undefined) throw dontSay(got);
      if (i >= len) return null;
      const k = i++;
      return { apply: template, args: data.map((d) => d.items[k]!), index: i, rests: data.map((d) => d.restAt(k)) };
    });
  },
  2, 2, MANY,
);

/**
 * CROSSMAP template [data1 data2 ...], or (crossmap template data1 data2
 * ...): the template's results for every combination of one member from
 * each, the first data's member changing slowest.
 */
control(
  "crossmap",
  (vm, a, n) => {
    const template = a[0]!;
    const inputs = a.length === 2 ? list(n, a[1]!).toArray() : a.slice(1);
    if (inputs.length === 0) throw bad(n, a[1]!);
    const data = inputs.map((d) => members(n, d).items);
    const total = data.reduce((p, d) => p * d.length, 1);
    if (total > MAX_BUILD) throw bad(n, a[1]!);
    const at = new Array<number>(data.length).fill(0); // an odometer over the data
    const out: Datum[] = [];
    let i = 0;
    vm.loop(n, (got) => {
      if (i > 0) {
        if (got === undefined) throw vm.noValue(n);
        out.push(got);
        for (let j = data.length - 1; j >= 0; j--) {
          const next = at[j]! + 1;
          if (next < data[j]!.length) {
            at[j] = next;
            break;
          }
          at[j] = 0;
        }
      }
      if (i >= total) return { result: LogoList.adopt(out) };
      i++;
      return { apply: template, args: data.map((d, j) => d[at[j]!]!), index: i };
    });
  },
  2, 2, MANY,
);

/**
 * CASCADE end template start: applies the template to start, then to its
 * result, and so on, `end` times if a number, else until the template
 * `end` outputs true; outputs the last value. In parentheses, several
 * template-start pairs run side by side (each template gets every
 * current value, ?1 ?2...; the output is the first), and an odd input at
 * the end is a final template, whose result is the output instead.
 */
control(
  "cascade",
  (vm, a, n) => {
    const end = a[0]!;
    const rest = a.slice(1);
    const final = rest.length % 2 === 1 ? rest.pop() : undefined;
    const templates = rest.filter((_, i) => i % 2 === 0);
    let values: readonly Datum[] = rest.filter((_, i) => i % 2 === 1);
    const limit = toNumber(end) === undefined ? -1 : count(n, end);
    const fresh: Datum[] = [];
    let rounds = 0;
    let state: "start" | "testing" | "stepping" | "final" = "start";
    let j = 0;
    const step = (k: number) => {
      state = "stepping";
      j = k;
      return { apply: templates[k]!, args: values, index: rounds + 1 };
    };
    const finish = () => {
      if (final === undefined) return { result: values[0]! };
      state = "final";
      return { apply: final, args: values, index: rounds };
    };
    const round = () => {
      if (limit >= 0) return rounds < limit ? step(0) : finish();
      state = "testing";
      return { apply: end, args: values, index: rounds + 1 };
    };
    vm.loop(n, (got) => {
      if (state === "start") return round();
      if (got === undefined) throw vm.noValue(n);
      if (state === "testing") return bool(n, got) ? finish() : step(0);
      if (state === "stepping") {
        fresh[j] = got;
        if (j + 1 < templates.length) return step(j + 1);
        values = fresh.slice();
        rounds++;
        return round();
      }
      return { result: got };
    });
  },
  3, 3, MANY,
);
fn("#", (vm) => vm.iteration(), 0);
fn(
  "?rest",
  (vm, a, n) => {
    const k = a.length > 0 ? int(n, a[0]!) : 1;
    const v = vm.restData(k);
    if (v === undefined) throw bad(n, a[0]!);
    return v;
  },
  0, 0, 1,
);

// Backquote ---------------------------------------------------------------

/**
 * What follows a "," (an instruction list for one value) or ",@" (for a
 * list whose members are spliced in): `,[...]`, or a word written against
 * it, `,:x`, which is short for `,[:x]`. Undefined for any other member.
 */
function unquote(
  l: LogoList,
  i: number,
  name: string,
): { readonly run: LogoList; readonly splice: boolean; readonly prefix: string; readonly width: number } | undefined {
  const x = l.at(i);
  if (typeof x !== "string") return undefined;
  // ", and :, make a quoted word or a variable from a word's value.
  const prefix = x.startsWith('",') || x.startsWith(":,") ? x[0]! : "";
  const body = x.slice(prefix.length);
  if (!body.startsWith(",")) return undefined;
  const splice = prefix === "" && body.startsWith(",@");
  const rest = body.slice(splice ? 2 : 1);
  if (rest !== "") return { run: listOf(rest), splice, prefix, width: 1 };
  const next = l.at(i + 1);
  if (next === undefined) throw bad(name, l);
  return { run: runnable(next, name), splice, prefix, width: 2 };
}

/** The lists backquote runs, depth first, left to right. */
function unquotes(l: LogoList, name: string, out: LogoList[]): void {
  for (let i = 0; i < l.length; ) {
    const u = unquote(l, i, name);
    if (u) {
      out.push(u.run);
      i += u.width;
      continue;
    }
    const x = l.at(i)!;
    if (isList(x)) unquotes(x, name, out);
    i++;
  }
}

/** Backquote's output: `l` with the values (in unquotes' order) put in. */
function fill(l: LogoList, name: string, vals: readonly Datum[], pos: { i: number }): LogoList {
  const out: Datum[] = [];
  for (let i = 0; i < l.length; ) {
    const u = unquote(l, i, name);
    if (u) {
      const v = vals[pos.i++]!;
      if (u.prefix !== "") out.push(u.prefix + word(name, v));
      else if (!u.splice) out.push(v);
      else if (isList(v)) for (const x of v) out.push(x);
      else out.push(word(name, v)); // a word goes in whole, as SENTENCE would put it (UCBLogo)
      i += u.width;
      continue;
    }
    const x = l.at(i)!;
    out.push(isList(x) ? fill(x, name, vals, pos) : x);
    i++;
  }
  return LogoList.adopt(out);
}

/**
 * ` [a ,[sum 1 2] ,@[bf [x y z]]] outputs [a 3 y z]: the list with each
 * , and its instruction list replaced by that list's value, and each ,@
 * by the members of its list's value (a word's value goes in whole), in
 * sublists too.
 */
control(
  "`",
  (vm, a, n) => {
    const template = list(n, a[0]!);
    const runs: LogoList[] = [];
    unquotes(template, n, runs);
    const vals: Datum[] = [];
    let started = false;
    vm.loop(n, (got) => {
      if (started) {
        if (got === undefined) throw vm.noValue(n);
        vals.push(got);
      }
      started = true;
      if (vals.length < runs.length) return { run: runs[vals.length]!, expr: true };
      return { result: fill(template, n, vals, { i: 0 }) };
    });
  },
  1,
);

// Workspace -------------------------------------------------------------------

fn("define", (vm, a, n) => vm.define(a[0]!, list(n, a[1]!)), 2);
fn(".defmacro", (vm, a, n) => vm.define(a[0]!, list(n, a[1]!), true), 2);
fn("text", (vm, a, n) => vm.text(word(n, a[0]!)), 1);

/** Names: a word, or a list of words. */
function names(name: string, v: Datum | undefined): string[] {
  if (v === undefined) return [];
  return (isList(v) ? v.toArray() : [v]).map((x) => word(name, x));
}

/** A contents list (workspace.ts): names of procedures, or [[procedures] [variables] [property lists]]. */
function contentsList(name: string, v: Datum): Contents {
  if (isList(v) && v.length > 0 && isList(v.at(0)!)) {
    if (v.length > 3) throw bad(name, v);
    return { procs: names(name, v.at(0)), vars: names(name, v.at(1)).map(lower), plists: names(name, v.at(2)) };
  }
  return { procs: names(name, v), vars: [], plists: [] };
}

/** The whole workspace, unburied (or only what's buried). */
function everything(vm: Interpreter, buried: boolean): Contents {
  const b = vm.buried;
  return {
    procs: vm.procedures().map((p) => p.name).filter((p) => b.procs.has(lower(p)) === buried),
    vars: vm.variableNames().filter((v) => b.vars.has(v) === buried),
    plists: vm.plists.names().filter((p) => b.plists.has(p) === buried),
  };
}

const NONE: Contents = { procs: [], vars: [], plists: [] };
const contentsDatum = (c: Contents): LogoList => listOf(LogoList.of(c.procs), LogoList.of(c.vars), LogoList.of(c.plists));

/** A value as Logo source: words quoted, lists and arrays as SHOW writes them. */
const source = (v: Datum): string => (typeof v === "string" ? `"${v}` : showForm(v));

/**
 * PO and friends: each procedure's definition (or just its TO line), then
 * a MAKE per variable and a PPROP per property, so the printout can be
 * typed back in.
 */
function printout(vm: Interpreter, c: Contents, titlesOnly: boolean): void {
  c.procs.forEach((name, i) => {
    const p = vm.procedure(name);
    if (!p) {
      if (PRIMS.has(lower(name))) throw new LogoError(`${lower(name)} is a primitive`, E.IS_PRIMITIVE);
      throw new LogoError(`I don't know how to ${name}`, E.DONT_KNOW);
    }
    if (titlesOnly) {
      vm.print(vm.title(p));
      return;
    }
    for (const line of vm.definition(p)) vm.print(line);
    vm.print(""); // after each definition, as UCBLogo
  });
  for (const v of c.vars) vm.print(`make "${v} ${source(vm.lookup(v))}`);
  for (const pl of c.plists) {
    const items = vm.plists.plist(pl);
    for (let i = 0; i < items.length; i += 2) vm.print(`pprop "${pl} "${wordText(items.at(i) as string)} ${source(items.at(i + 1)!)}`);
  }
}

function eraseContents(vm: Interpreter, c: Contents): void {
  for (const p of c.procs) vm.erase(p);
  for (const v of c.vars) {
    vm.eraseVariable(v);
    vm.buried.vars.delete(v);
  }
  for (const pl of c.plists) {
    vm.plists.erase(pl);
    vm.buried.plists.delete(lower(pl));
  }
}

function setBuried(vm: Interpreter, c: Contents, on: boolean): void {
  const b = vm.buried;
  const mark = (set: Set<string>, names: readonly string[]): void => {
    for (const x of names) {
      if (on) set.add(lower(x));
      else set.delete(lower(x));
    }
  };
  mark(b.procs, c.procs);
  mark(b.vars, c.vars);
  mark(b.plists, c.plists);
}

fn("erase er", (vm, a, n) => eraseContents(vm, contentsList(n, a[0]!)), 1);
fn("ern", (vm, a, n) => eraseContents(vm, { ...NONE, vars: names(n, a[0]!).map(lower) }), 1);
fn("erall", (vm) => eraseContents(vm, everything(vm, false)), 0);
fn("erps", (vm) => eraseContents(vm, { ...NONE, procs: everything(vm, false).procs }), 0);
fn("erns", (vm) => eraseContents(vm, { ...NONE, vars: everything(vm, false).vars }), 0);
fn("po", (vm, a, n) => printout(vm, contentsList(n, a[0]!), false), 1);
fn("pot", (vm, a, n) => printout(vm, contentsList(n, a[0]!), true), 1);
fn("pots", (vm) => printout(vm, { ...NONE, procs: everything(vm, false).procs }, true), 0);
fn("pops", (vm) => printout(vm, { ...NONE, procs: everything(vm, false).procs }, false), 0);
fn("pons", (vm) => printout(vm, { ...NONE, vars: everything(vm, false).vars }, false), 0);
fn("poall", (vm) => printout(vm, everything(vm, false), false), 0);
fn("contents", (vm) => contentsDatum(everything(vm, false)), 0);
fn("buried", (vm) => contentsDatum(everything(vm, true)), 0);
fn("procedures", (vm) => LogoList.of(everything(vm, false).procs), 0);
fn("bury", (vm, a, n) => setBuried(vm, contentsList(n, a[0]!), true), 1);
fn("unbury", (vm, a, n) => setBuried(vm, contentsList(n, a[0]!), false), 1);

// Property lists: named collections of name-value pairs, outside variables.
fn("pprop", (vm, a, n) => vm.plists.put(word(n, a[0]!), word(n, a[1]!), a[2]!), 3);
fn("gprop", (vm, a, n) => vm.plists.get(word(n, a[0]!), word(n, a[1]!)) ?? LogoList.EMPTY, 2);
fn("remprop", (vm, a, n) => vm.plists.remove(word(n, a[0]!), word(n, a[1]!)), 2);
fn("plist", (vm, a, n) => vm.plists.plist(word(n, a[0]!)), 1);
fn("procedurep procedure?", (vm, a, n) => tf(PRIMS.has(lower(word(n, a[0]!))) || !!vm.procedure(word(n, a[0]!))), 1);
fn("primitivep primitive?", (_, a, n) => tf(PRIMS.has(lower(word(n, a[0]!)))), 1);
fn("definedp defined?", (vm, a, n) => tf(!!vm.procedure(word(n, a[0]!))), 1);
fn("macrop macro?", (vm, a, n) => tf(!!vm.procedure(word(n, a[0]!))?.macro), 1);
// One input, which may be left off at the end of a line (parser.ts).
fn("help", (vm, a, n) => help(vm, PRIMS, a.length > 0 ? word(n, a[0]!) : undefined), 1, 0, 1);
