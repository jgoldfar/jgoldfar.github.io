/**
 * The parser: a Logo list (an instruction line, or a list given to RUN,
 * REPEAT, IF...) to a flat instruction array in postfix order, which the
 * interpreter runs on its explicit stack.
 *
 * Parsing needs to know how many inputs each procedure takes, which can
 * change whenever a procedure is defined, so results are cached per list
 * and per workspace generation (bumped by TO and ERASE).
 *
 * Syntax follows UCBLogo:
 *  - Words are split at ( ) and the infix operators + - * / = < > <= >= <>,
 *    except quoted words, which end only at a parenthesis.
 *  - "-" at the start of a word, or after "(" or another operator, is
 *    unary minus: `fd -10`, `sum 3 -2` (two inputs), but `7-2` and `7 - 2`
 *    subtract.
 *  - Precedence, loosest first: comparisons, + -, * /, unary minus.
 *  - A procedure takes its default number of inputs; inside parentheses,
 *    as many as precede the ")" (within its min..max).
 */
import { isNumeric } from "./format.ts";
import { PRIMS, type Prim } from "./primitives.ts";
import { isList, LogoError, type Datum, type LogoList } from "./types.ts";

export type Instr =
  | { readonly op: "const"; readonly v: Datum }
  | { readonly op: "var"; readonly name: string }
  | { readonly op: "call"; readonly name: string; readonly argc: number; readonly prim: Prim | undefined }
  /** End of an instruction: its value, if any, must not be left unused. */
  | { readonly op: "end" };

export type CallInstr = Extract<Instr, { op: "call" }>;

/**
 * "stmt": every instruction must leave no value (procedure lines, REPEAT).
 * "expr": the last instruction's value is the list's result (RUN, IF).
 */
export type Mode = "stmt" | "expr";

export interface Arity {
  readonly min: number;
  readonly dflt: number;
  readonly max: number;
}

export interface Workspace {
  readonly generation: number;
  arity(name: string): Arity | undefined;
}

type Token =
  | { readonly t: "word"; readonly s: string }
  | { readonly t: "num"; readonly v: number }
  | { readonly t: "quote"; readonly s: string }
  | { readonly t: "var"; readonly s: string }
  | { readonly t: "list"; readonly v: LogoList }
  | { readonly t: "op"; readonly s: string }
  | { readonly t: "open" }
  | { readonly t: "close" }
  | { readonly t: "neg" };

const END: Instr = { op: "end" };
const INFIX = "+-*/=<>";
const EXPONENT = /^(?:\d+\.?\d*|\.\d+)e$/i;

/** Infix operators by precedence level, loosest first, with their primitives. */
const LEVELS: readonly Readonly<Record<string, string>>[] = [
  { "=": "equalp", "<": "lessp", ">": "greaterp", "<=": "lessequalp", ">=": "greaterequalp", "<>": "notequalp" },
  { "+": "sum", "-": "difference" },
  { "*": "product", "/": "quotient" },
];

interface CacheEntry {
  readonly ws: Workspace;
  readonly gen: number;
  stmt: Instr[] | null;
  expr: Instr[] | null;
}

const cache = new WeakMap<LogoList, CacheEntry>();

export function compile(list: LogoList, mode: Mode, ws: Workspace): Instr[] {
  let entry = cache.get(list);
  if (!entry || entry.ws !== ws || entry.gen !== ws.generation) {
    entry = { ws, gen: ws.generation, stmt: null, expr: null };
    cache.set(list, entry);
  }
  const hit = entry[mode];
  if (hit) return hit;
  const parser = new Parser(tokenize(list), ws);
  parser.instructions(mode);
  entry[mode] = parser.code;
  return parser.code;
}

function tokenize(list: LogoList): Token[] {
  const out: Token[] = [];
  for (const item of list) {
    if (isList(item)) out.push({ t: "list", v: item });
    else if (typeof item === "number") out.push({ t: "num", v: item });
    else splitWord(item, out);
  }
  return out;
}

function splitWord(w: string, out: Token[]): void {
  let i = 0;
  let operand = false; // just after an operand, "-" subtracts
  while (i < w.length) {
    const c = w[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < w.length && w[j] !== "(" && w[j] !== ")") j++;
      out.push({ t: "quote", s: w.slice(i + 1, j) });
      i = j;
      operand = true;
    } else if (c === "(") {
      out.push({ t: "open" });
      i++;
      operand = false;
    } else if (c === ")") {
      out.push({ t: "close" });
      i++;
      operand = true;
    } else if (c === "-" && !operand && i + 1 < w.length) {
      out.push({ t: "neg" });
      i++;
    } else if (INFIX.includes(c)) {
      const next = w[i + 1] ?? "";
      const op = (c === "<" && (next === "=" || next === ">")) || (c === ">" && next === "=") ? c + next : c;
      out.push({ t: "op", s: op });
      i += op.length;
      operand = false;
    } else {
      let j = i;
      while (j < w.length) {
        const d = w[j]!;
        if (d === "(" || d === ")") break;
        // The sign of an exponent (1e-3) belongs to the number.
        if (INFIX.includes(d) && !((d === "+" || d === "-") && EXPONENT.test(w.slice(i, j)))) break;
        j++;
      }
      const s = w.slice(i, j);
      if (s.startsWith(":")) out.push({ t: "var", s: s.slice(1) });
      else if (isNumeric(s)) out.push({ t: "num", v: Number(s) });
      else out.push({ t: "word", s });
      i = j;
      operand = true;
    }
  }
}

class Parser {
  readonly code: Instr[] = [];
  private i = 0;

  constructor(
    private readonly toks: readonly Token[],
    private readonly ws: Workspace,
  ) {}

  instructions(mode: Mode): void {
    while (this.i < this.toks.length) {
      if (this.toks[this.i]!.t === "close") throw new LogoError("unexpected ')'");
      this.expr();
      if (mode === "stmt" || this.i < this.toks.length) this.code.push(END);
    }
  }

  private expr(): void {
    this.binary(0);
  }

  private binary(level: number): void {
    const ops = LEVELS[level];
    if (!ops) {
      this.unary();
      return;
    }
    this.binary(level + 1);
    for (;;) {
      const t = this.toks[this.i];
      if (!t || t.t !== "op" || !Object.hasOwn(ops, t.s)) return;
      this.i++;
      if (this.i >= this.toks.length) throw new LogoError(`not enough inputs to ${t.s}`);
      this.binary(level + 1);
      this.call(ops[t.s]!, 2);
    }
  }

  private unary(): void {
    const t = this.toks[this.i];
    if (t && (t.t === "neg" || (t.t === "op" && t.s === "-"))) {
      this.i++;
      if (this.i >= this.toks.length) throw new LogoError("not enough inputs to -");
      this.unary();
      this.call("minus", 1);
      return;
    }
    this.primary();
  }

  private primary(): void {
    const t = this.toks[this.i++];
    if (!t) throw new LogoError("not enough inputs");
    switch (t.t) {
      case "num":
      case "list":
        this.code.push({ op: "const", v: t.v });
        return;
      case "quote":
        this.code.push({ op: "const", v: t.s });
        return;
      case "var":
        this.code.push({ op: "var", name: t.s.toLowerCase() });
        return;
      case "word":
        this.procedure(t.s, false);
        return;
      case "open":
        this.paren();
        return;
      case "close":
        throw new LogoError("unexpected ')'");
      case "op":
        throw new LogoError(`not enough inputs to ${t.s}`);
      case "neg":
        throw new LogoError("not enough inputs to -");
    }
  }

  private paren(): void {
    const t = this.toks[this.i];
    if (t && t.t === "word") {
      this.i++;
      this.procedure(t.s, true);
    } else {
      this.expr();
    }
    const c = this.toks[this.i++];
    if (!c) throw new LogoError("')' not found");
    if (c.t !== "close") throw new LogoError("too much inside ()'s");
  }

  private procedure(name: string, parens: boolean): void {
    const key = name.toLowerCase();
    if (key === "to") throw new LogoError("to can only be used at the top level");
    const arity = this.ws.arity(key);
    if (!arity) throw new LogoError(`I don't know how to ${name}`);
    let n = 0;
    if (parens) {
      while (this.i < this.toks.length && this.toks[this.i]!.t !== "close") {
        this.expr();
        n++;
      }
      if (n < arity.min) throw new LogoError(`not enough inputs to ${name}`);
      if (n > arity.max) throw new LogoError("too much inside ()'s");
    } else {
      for (; n < arity.dflt; n++) {
        const next = this.toks[this.i];
        if (!next || next.t === "close") throw new LogoError(`not enough inputs to ${name}`);
        this.expr();
      }
    }
    this.call(key, n);
  }

  private call(name: string, argc: number): void {
    this.code.push({ op: "call", name, argc, prim: PRIMS.get(name) });
  }
}
