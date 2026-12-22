/**
 * The reader: source text to a Logo list of words, nested lists and arrays.
 *
 * Only whitespace and brackets separate words here. Parentheses and infix
 * operators are split later, when a list is run (parser.ts), as in UCBLogo:
 * [fd 10+20] is the list of the two words "fd" and "10+20".
 *
 *  - ";" starts a comment to the end of the line; "~" at the end of a line
 *    joins the next line on.
 *  - [ ] make a list; { } make an array, {a b}@0 one whose first index is 0.
 *  - A backslash makes the next character ordinary, and so do vertical bars
 *    around any number of them: "|hello world| and "hello\ world are both
 *    one word. Neither the bars nor the backslash are part of the word.
 *    The parser then treats such a word whole (see `literalAt`), so
 *    "|(a)| and |a+b| aren't split at the parentheses or the "+".
 */
import { E, LogoArray, LogoError, LogoList, type Datum } from "./types.ts";

const CONTINUATION = /~[ \t]*(?:\r?\n|$)/y;
const ORIGIN = /@(-?\d+)/y;

function isSpace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

/**
 * Words the reader built with bars or backslashes, by list store and store
 * index (which BUTFIRST and FPUT keep, see LogoList). The value says
 * whether the first character was escaped (so a leading " or : is part of
 * the name, not a quote or a variable).
 */
const literals = new WeakMap<readonly Datum[], Map<number, boolean>>();

/**
 * Whether item `i` of `list` was written with bars or backslashes: undefined
 * if not, else whether its first character was escaped. Lists built by
 * primitives (SENTENCE, LPUT...) don't carry this; their words are split
 * like any other. BUTFIRST of a list the reader built does, so a CASE
 * clause's instructions parse as written.
 */
export function literalAt(list: LogoList, i: number): boolean | undefined {
  return literals.get(list.store)?.get(list.length - 1 - i);
}

interface Open {
  readonly close: "]" | "}" | "";
  readonly items: Datum[];
  marks: Map<number, boolean> | null;
}

export function read(text: string): LogoList {
  const stack: Open[] = [{ close: "", items: [], marks: null }];
  let word = "";
  let escaped = false; // the word so far has escaped characters
  let firstEscaped = false;
  let inBars = false;
  const top = (): Open => stack[stack.length - 1]!;
  const flush = (): void => {
    if (word === "" && !escaped) return;
    const t = top();
    if (escaped) (t.marks ??= new Map()).set(t.items.length, firstEscaped);
    t.items.push(word);
    word = "";
    escaped = false;
    firstEscaped = false;
  };
  const addEscaped = (c: string): void => {
    if (word === "") firstEscaped = true;
    escaped = true;
    word += c;
  };
  const finish = (o: Open): LogoList => {
    const n = o.items.length;
    const l = LogoList.adopt(o.items);
    if (o.marks) {
      const byStore = new Map<number, boolean>();
      for (const [i, first] of o.marks) byStore.set(n - 1 - i, first);
      literals.set(l.store, byStore);
    }
    return l;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\" && i + 1 < text.length) {
      addEscaped(text[++i]!);
      continue;
    }
    if (c === "|") {
      inBars = !inBars;
      if (word === "") firstEscaped = true;
      escaped = true;
      continue;
    }
    if (inBars) {
      addEscaped(c);
      continue;
    }
    if (c === ";") {
      flush();
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
      continue;
    }
    if (c === "~") {
      CONTINUATION.lastIndex = i;
      if (CONTINUATION.test(text)) {
        flush();
        i = CONTINUATION.lastIndex - 1;
        continue;
      }
    }
    if (isSpace(c)) {
      flush();
    } else if (c === "[" || c === "{") {
      flush();
      stack.push({ close: c === "[" ? "]" : "}", items: [], marks: null });
    } else if (c === "]" || c === "}") {
      flush();
      const o = top();
      if (o.close !== c) {
        throw c === "]"
          ? new LogoError("unexpected ']'", E.UNEXPECTED_BRACKET)
          : new LogoError("unexpected '}'", E.UNEXPECTED_BRACE);
      }
      stack.pop();
      if (c === "]") {
        top().items.push(finish(o));
      } else {
        ORIGIN.lastIndex = i + 1;
        const m = ORIGIN.exec(text);
        if (m) i = ORIGIN.lastIndex - 1;
        top().items.push(new LogoArray(o.items, m ? Number(m[1]) : 1));
      }
    } else {
      word += c;
    }
  }
  flush();
  if (stack.length > 1) throw new LogoError(top().close === "]" ? "missing ']'" : "missing '}'");
  return finish(stack[0]!);
}

/**
 * True while the input so far needs another line: a "[" or "{" is still
 * open, a "|" isn't closed, or the last line ends with "~". The console
 * then shows the "~" prompt.
 */
export function incomplete(text: string): boolean {
  let depth = 0;
  let last = "";
  let inBars = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\") {
      i++;
      last = "\\";
    } else if (c === "|") {
      inBars = !inBars;
      last = c;
    } else if (inBars) {
      continue;
    } else if (c === ";") {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (c === "\n") {
      last = "";
    } else if (!isSpace(c)) {
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth--;
      last = c;
    }
  }
  return inBars || depth > 0 || last === "~";
}

/** The first word of an instruction line, lowercase, and whether it's alone; null if none or unreadable. */
export function lineHead(src: string): { readonly head: string; readonly alone: boolean } | null {
  try {
    const line = read(src);
    const head = line.at(0);
    return typeof head === "string" ? { head: head.toLowerCase(), alone: line.length === 1 } : null;
  } catch {
    return null;
  }
}

/**
 * A program's text in instruction lines (a line plus any a "[", "|" or
 * "~" continues onto), sorted into TO...END definitions and everything
 * else, for share links: definitions are only defined, the rest runs only
 * when the visitor asks. Unreadable lines count as "everything else", so
 * they report their error when (if) they run.
 */
export function splitProgram(text: string): { readonly definitions: readonly string[]; readonly commands: readonly string[] } {
  const definitions: string[] = [];
  const commands: string[] = [];
  let chunk: string[] = [];
  let inDefinition = false;
  for (const line of text.split(/\r?\n/)) {
    chunk.push(line);
    const src = chunk.join("\n");
    if (incomplete(src)) continue;
    chunk = [];
    if (src.trim() === "") continue;
    const h = lineHead(src);
    if (inDefinition) {
      definitions.push(src);
      if (h?.head === "end" && h.alone) inDefinition = false;
    } else if (h?.head === "to" || h?.head === ".macro") {
      definitions.push(src);
      inDefinition = true;
    } else {
      commands.push(src);
    }
  }
  if (chunk.length > 0) commands.push(chunk.join("\n")); // unfinished: its error shows when run
  return { definitions, commands };
}
