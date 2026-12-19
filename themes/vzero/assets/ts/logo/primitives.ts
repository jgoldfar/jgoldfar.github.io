/**
 * Logo primitives, under their UCBLogo names and abbreviations.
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
import { printForm, showForm, toNumber, wordText } from "./format.ts";
import type { Interpreter } from "./interpreter.ts";
import { isList, LogoError, type Datum, type LogoList } from "./types.ts";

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

function bad(name: string, v: Datum): LogoError {
  return new LogoError(`${name} doesn't like ${showForm(v)} as input`);
}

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
  if (isList(v)) throw bad(name, v);
  return wordText(v);
}

function bool(name: string, v: Datum): boolean {
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s === "true") return true;
    if (s === "false") return false;
  }
  throw bad(name, v);
}

const tf = (b: boolean): string => (b ? "true" : "false");
const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (rad: number): number => (rad * 180) / Math.PI;

/** EQUALP: numbers by value, words ignoring case, lists element by element. */
export function equal(a: Datum, b: Datum): boolean {
  if (isList(a) || isList(b)) {
    return isList(a) && isList(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]!));
  }
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== undefined && nb !== undefined) return na === nb;
  return wordText(a).toLowerCase() === wordText(b).toLowerCase();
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
fn("pos", (vm) => [vm.turtle.x, vm.turtle.y], 0);

function point(name: string, v: Datum): readonly [number, number] {
  const p = list(name, v);
  if (p.length !== 2) throw bad(name, v);
  return [num(name, p[0]!), num(name, p[1]!)];
}

fn("setpos", (vm, a, n) => vm.turtle.moveTo(...point(n, a[0]!)), 1);
fn("towards", (vm, a, n) => vm.turtle.towards(...point(n, a[0]!)), 1);

// Output --------------------------------------------------------------------

fn("print pr", (vm, a) => vm.print(a.map(printForm).join(" ")), 1, 0, MANY);
fn("show", (vm, a) => vm.print(a.map(showForm).join(" ")), 1, 0, MANY);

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
fn(
  "random",
  (_, a, n) => {
    if (a.length === 2) {
      const lo = int(n, a[0]!);
      const hi = int(n, a[1]!);
      if (hi < lo) throw bad(n, a[1]!);
      return lo + Math.floor(Math.random() * (hi - lo + 1));
    }
    const k = int(n, a[0]!);
    if (k <= 0) throw bad(n, a[0]!);
    return Math.floor(Math.random() * k);
  },
  1, 1, 2,
);

// Predicates and logic ----------------------------------------------------

fn("equalp equal?", (_, a) => tf(equal(a[0]!, a[1]!)), 2);
fn("notequalp notequal?", (_, a) => tf(!equal(a[0]!, a[1]!)), 2);
fn("lessp less?", (_, a, n) => tf(num(n, a[0]!) < num(n, a[1]!)), 2);
fn("greaterp greater?", (_, a, n) => tf(num(n, a[0]!) > num(n, a[1]!)), 2);
fn("lessequalp lessequal?", (_, a, n) => tf(num(n, a[0]!) <= num(n, a[1]!)), 2);
fn("greaterequalp greaterequal?", (_, a, n) => tf(num(n, a[0]!) >= num(n, a[1]!)), 2);
fn("numberp number?", (_, a) => tf(toNumber(a[0]!) !== undefined), 1);
fn("wordp word?", (_, a) => tf(!isList(a[0]!)), 1);
fn("listp list?", (_, a) => tf(isList(a[0]!)), 1);
fn(
  "emptyp empty?",
  (_, a) => {
    const v = a[0]!;
    return tf(isList(v) ? v.length === 0 : wordText(v) === "");
  },
  1,
);
fn(
  "memberp member?",
  (_, a) => {
    const x = a[0]!;
    const c = a[1]!;
    if (isList(c)) return tf(c.some((y) => equal(x, y)));
    if (isList(x)) return "false";
    const ch = wordText(x).toLowerCase();
    return tf(ch.length === 1 && wordText(c).toLowerCase().includes(ch));
  },
  2,
);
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
  const s = wordText(v);
  if (s === "") throw bad(name, v);
  return onWord(s);
}

fn("first", (_, a, n) => part(n, a[0]!, (l) => l[0]!, (s) => s[0]!), 1);
fn("butfirst bf", (_, a, n) => part(n, a[0]!, (l) => l.slice(1), (s) => s.slice(1)), 1);
fn("last", (_, a, n) => part(n, a[0]!, (l) => l[l.length - 1]!, (s) => s[s.length - 1]!), 1);
fn("butlast bl", (_, a, n) => part(n, a[0]!, (l) => l.slice(0, -1), (s) => s.slice(0, -1)), 1);
fn(
  "item",
  (_, a, n) => {
    const i = int(n, a[0]!);
    const v = a[1]!;
    const items: readonly Datum[] | string = isList(v) ? v : wordText(v);
    const it = i >= 1 ? items[i - 1] : undefined;
    if (it === undefined) throw bad(n, a[0]!);
    return it;
  },
  2,
);
fn(
  "count",
  (_, a) => {
    const v = a[0]!;
    return isList(v) ? v.length : wordText(v).length;
  },
  1,
);
fn("fput", (_, a, n) => [a[0]!, ...list(n, a[1]!)], 2);
fn("lput", (_, a, n) => [...list(n, a[1]!), a[0]!], 2);
fn("list", (_, a) => [...a], 2, 0, MANY);
fn("sentence se", (_, a) => a.flatMap((v) => (isList(v) ? v : [v])), 2, 0, MANY);
fn("word", (_, a, n) => a.map((v) => word(n, v)).join(""), 2, 0, MANY);

// Variables -----------------------------------------------------------------

fn("make", (vm, a, n) => vm.setVar(word(n, a[0]!).toLowerCase(), a[1]!), 2);
fn("thing", (vm, a, n) => vm.lookup(word(n, a[0]!).toLowerCase()), 1);
fn(
  "local",
  (vm, a, n) => {
    for (const v of a) {
      for (const name of isList(v) ? v : [v]) vm.declareLocal(word(n, name).toLowerCase());
    }
  },
  1, 1, MANY,
);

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
control(
  "run",
  (vm, a, n) => {
    const v = a[0]!;
    vm.runList(isList(v) ? v : [v], n);
  },
  1,
);
control("stop", (vm) => vm.stopProcedure(), 0);
control("output op", (vm, a) => vm.output(a[0]!), 1);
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

// Workspace -------------------------------------------------------------------

fn(
  "erase er",
  (vm, a, n) => {
    const v = a[0]!;
    for (const name of isList(v) ? v : [v]) vm.erase(word(n, name));
  },
  1,
);

const HELP = [
  "Turtle:  fd bk lt rt  pu pd  home cs clean  setxy setpos seth  st ht",
  "         xcor ycor heading pos towards",
  "Control: repeat forever repcount  if ifelse run  stop output  wait",
  "Data:    make thing local  print show  sum difference product quotient",
  "         first butfirst last butlast item count fput lput list se word",
  "Define:  to square :size   (then the body lines, then)   end",
  "Stop interrupts a program; Esc or bye closes the console.",
];
fn("help", (vm) => HELP.forEach((line) => vm.print(line, "info")), 0);
