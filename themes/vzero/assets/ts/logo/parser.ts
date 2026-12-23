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
 *    subtract, and `show - 4` is "not enough inputs to show".
 *  - Precedence, loosest first: comparisons, + -, * /, unary minus.
 *  - A procedure takes its default number of inputs; inside parentheses,
 *    as many as precede the ")", up to its maximum, after which infix
 *    operators apply to its output: (sum 1 2 3), (xcor + 1).
 */
import { isNumeric } from "./format.ts";
import { PRIMS, type Prim } from "./primitives.ts";
import { literalAt } from "./reader.ts";
import { E, LogoError, LogoList, type Datum } from "./types.ts";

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
  /** `s`: the numeral as written, when it was (RUNPARSE keeps -10 one word). */
  | { readonly t: "num"; readonly v: number; readonly s?: string }
  | { readonly t: "quote"; readonly s: string }
  | { readonly t: "var"; readonly s: string }
  | { readonly t: "const"; readonly v: Datum }
  | { readonly t: "op"; readonly s: string }
  | { readonly t: "open" }
  | { readonly t: "close" }
  | { readonly t: "neg" };

const END: Instr = { op: "end" };
const INFIX = "+-*/=<>";
const EXPONENT = /^(?:\d+\.?\d*|\.\d+)e$/i;
/** ?2 is short for (? 2). */
const SLOT = /^\?(\d+)$/;
/**
 * UCBLogo special forms whose last input may be left off when nothing
 * follows on the line: `help` alone, or `help "fd`.
 */
const TRAILING_OPTIONAL = new Set(["help"]);

/** Infix operators by precedence level, loosest first, with their primitives. */
const LEVELS: readonly Readonly<Record<string, string>>[] = [
  { "=": "equalp", "<": "lessp", ">": "greaterp", "<=": "lessequalp", ">=": "greaterequalp", "<>": "notequalp" },
  { "+": "sum", "-": "difference" },
  { "*": "product", "/": "quotient" },
];
/** An infix operator's symbol by its primitive, for error messages. */
const INFIX_NAME = new Map(LEVELS.flatMap((ops) => Object.entries(ops).map(([sym, prim]) => [prim, sym] as const)));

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

/**
 * Whether `name`, written plainly (no bars), parses back as a call to the
 * procedure of that name. TO and DEFINE refuse other names, which could
 * never be called: `a+b` (split at the "+"), `(a)`, `"a`, `:a`, `?2`.
 */
export function callable(name: string): boolean {
  const out: Token[] = [];
  splitWord(name, out);
  const t = out[0];
  return out.length === 1 && t !== undefined && t.t === "word" && t.s === name && !SLOT.test(name);
}

/**
 * RUNPARSE: the list as the parser splits it, one member per token:
 * [print 3+4] gives [print 3 + 4]. Numerals become numbers, as in UCBLogo
 * ([3.0 1e3] gives [3 1000]); a minus sign written against a number stays
 * part of it ([fd -10]). Other unary minus signs become the word "minus"
 * (UCBLogo writes `0 --`, a form of its own; LOGO-DEVIATIONS.md). Sublists
 * aren't split.
 */
export function runparse(list: LogoList): LogoList {
  const out: Datum[] = [];
  const toks = tokenize(list);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    switch (t.t) {
      case "num":
        out.push(t.v);
        break;
      case "const":
        out.push(t.v);
        break;
      case "word":
      case "op":
        out.push(t.s);
        break;
      case "quote":
        out.push(`"${t.s}`);
        break;
      case "var":
        out.push(`:${t.s}`);
        break;
      case "open":
        out.push("(");
        break;
      case "close":
        out.push(")");
        break;
      case "neg": {
        const next = toks[i + 1];
        if (next?.t === "num" && next.s !== undefined) {
          out.push(-next.v);
          i++;
        } else {
          out.push("minus");
        }
        break;
      }
    }
  }
  return LogoList.adopt(out);
}

function tokenize(list: LogoList): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list.at(i)!;
    if (typeof item === "number") out.push({ t: "num", v: item });
    else if (typeof item !== "string") out.push({ t: "const", v: item }); // a list or an array
    else {
      const lit = literalAt(list, i);
      if (lit === undefined) splitWord(item, out);
      else literalWord(item, lit, out);
    }
  }
  return out;
}

/** A word written with bars or backslashes: one token, never split. */
function literalWord(w: string, firstEscaped: boolean, out: Token[]): void {
  if (!firstEscaped && w.startsWith('"')) out.push({ t: "quote", s: w.slice(1) });
  else if (!firstEscaped && w.startsWith(":")) out.push({ t: "var", s: w.slice(1) });
  else out.push({ t: "word", s: w });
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
      else if (isNumeric(s)) out.push({ t: "num", v: Number(s), s });
      else out.push({ t: "word", s });
      i = j;
      operand = true;
    }
  }
}

class Parser {
  readonly code: Instr[] = [];
  private i = 0;
  /** How many parentheses are open around the current token. */
  private depth = 0;
  /** code.length just after the last infix operator's call, to name it by its symbol. */
  private infixEnd = -1;

  constructor(
    /** Not readonly: procedure() splits `fd50` into two tokens. */
    private readonly toks: Token[],
    private readonly ws: Workspace,
  ) {}

  instructions(mode: Mode): void {
    while (this.i < this.toks.length) {
      if (this.toks[this.i]!.t === "close") throw new LogoError("unexpected ')'", E.UNEXPECTED_PAREN);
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
    this.operators(level);
  }

  /** The operators of one level after a left operand already parsed. */
  private operators(level: number): void {
    const ops = LEVELS[level]!;
    for (;;) {
      const t = this.toks[this.i];
      if (!t || t.t !== "op" || !Object.hasOwn(ops, t.s)) return;
      this.i++;
      if (this.i >= this.toks.length) throw new LogoError(`not enough inputs to ${t.s}`, E.NOT_ENOUGH_INPUTS);
      this.binary(level + 1);
      this.call(ops[t.s]!, 2);
      this.infixEnd = this.code.length;
    }
  }

  private unary(): void {
    const t = this.toks[this.i];
    if (t && (t.t === "neg" || (t.t === "op" && t.s === "-"))) {
      this.i++;
      if (this.i >= this.toks.length) throw new LogoError("not enough inputs to -", E.NOT_ENOUGH_INPUTS);
      this.unary();
      this.call("minus", 1);
      return;
    }
    this.primary();
  }

  private primary(): void {
    const t = this.toks[this.i++];
    if (!t) throw new LogoError("not enough inputs", E.NOT_ENOUGH_INPUTS);
    switch (t.t) {
      case "num":
      case "const":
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
        throw new LogoError("unexpected ')'", E.UNEXPECTED_PAREN);
      case "op":
        throw new LogoError(`not enough inputs to ${t.s}`, E.NOT_ENOUGH_INPUTS);
      case "neg":
        throw new LogoError("not enough inputs to -", E.NOT_ENOUGH_INPUTS);
    }
  }

  /**
   * A parenthesized call or expression. UCBLogo's wording when it doesn't
   * close: "too many ('s" at the end of the line; "too many inputs to f"
   * when what's left over follows a call (f's, or the last operator's);
   * else "too much inside ()'s".
   */
  private paren(): void {
    const t = this.toks[this.i];
    this.depth++;
    if (t && t.t === "word") {
      this.i++;
      this.procedure(t.s, true);
      // (f + 1): what follows a procedure's last input applies to its output.
      for (let level = LEVELS.length - 1; level >= 0; level--) this.operators(level);
    } else {
      this.expr();
    }
    this.depth--;
    const c = this.toks[this.i++];
    if (!c) throw new LogoError("too many ('s", E.PAREN_NOT_FOUND);
    if (c.t !== "close") {
      const last = this.code.at(-1);
      if (last?.op === "call") {
        const name = this.infixEnd === this.code.length ? INFIX_NAME.get(last.name) ?? last.name : last.name;
        throw new LogoError(`too many inputs to ${name}`, E.TOO_MUCH_IN_PARENS);
      }
      throw new LogoError("too much inside ()'s", E.TOO_MUCH_IN_PARENS);
    }
  }

  private procedure(name: string, parens: boolean): void {
    let key = name.toLowerCase();
    if (key === "to" || key === ".macro") throw new LogoError(`${key} can only be used at the top level`, E.TO_IN_PROC);
    const slot = SLOT.exec(key);
    if (slot) {
      // ?2 is short for (? 2): input 2 of an explicit-slot template.
      this.code.push({ op: "const", v: Number(slot[1]) });
      this.call("?", 1);
      return;
    }
    let arity = this.ws.arity(key);
    if (!arity) {
      // As UCBLogo: with no procedure fd50, `fd50` is `fd 50` (a known
      // name, then digits). Defining fd50 bumps the generation, so the
      // line is parsed again and calls it instead.
      const m = /^(.*\D)(\d+)$/.exec(name);
      arity = m ? this.ws.arity(m[1]!.toLowerCase()) : undefined;
      if (!m || !arity) throw new LogoError(`I don't know how to ${name}`, E.DONT_KNOW);
      this.toks.splice(this.i, 0, { t: "num", v: Number(m[2]), s: m[2]! });
      name = m[1]!;
      key = name.toLowerCase();
    }
    let n = 0;
    // A "-" with a space after it subtracts, even where an input should
    // start, as in UCBLogo: `show - 4` has no input to subtract from.
    const input = (): void => {
      const next = this.toks[this.i];
      if (next?.t === "op" && next.s === "-") throw new LogoError(`not enough inputs to ${name}`, E.NOT_ENOUGH_INPUTS);
      this.expr();
    };
    if (parens) {
      while (n < arity.max && this.i < this.toks.length && this.toks[this.i]!.t !== "close") {
        input();
        n++;
      }
      if (n < arity.min) throw new LogoError(`not enough inputs to ${name}`, E.NOT_ENOUGH_INPUTS);
    } else {
      for (; n < arity.dflt; n++) {
        const next = this.toks[this.i];
        // A ")" ends the inputs only inside parentheses; else none matches it.
        if (next?.t === "close" && this.depth === 0) throw new LogoError("unexpected ')'", E.UNEXPECTED_PAREN);
        if (!next || next.t === "close") {
          if (n >= arity.min && TRAILING_OPTIONAL.has(key)) break;
          throw new LogoError(`not enough inputs to ${name}`, E.NOT_ENOUGH_INPUTS);
        }
        input();
      }
    }
    this.call(key, n);
  }

  private call(name: string, argc: number): void {
    this.code.push({ op: "call", name, argc, prim: PRIMS.get(name) });
  }
}
