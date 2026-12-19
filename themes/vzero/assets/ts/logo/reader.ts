/**
 * The reader: source text to a Logo list of words and nested lists.
 *
 * Only whitespace and square brackets separate words here. Parentheses and
 * infix operators are split later, when a list is run (parser.ts), as in
 * UCBLogo: [fd 10+20] is the list of the two words "fd" and "10+20".
 * A ";" starts a comment to the end of the line; a "~" at the end of a line
 * joins the next line on.
 */
import { LogoError, type Datum, type LogoList } from "./types.ts";

const CONTINUATION = /~[ \t]*(?:\r?\n|$)/y;

function isSpace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

export function read(text: string): LogoList {
  const stack: Datum[][] = [[]];
  let word = "";
  const flush = (): void => {
    if (word !== "") {
      stack[stack.length - 1]!.push(word);
      word = "";
    }
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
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
    } else if (c === "[") {
      flush();
      stack.push([]);
    } else if (c === "]") {
      flush();
      if (stack.length === 1) throw new LogoError("unexpected ']'");
      const inner = stack.pop()!;
      stack[stack.length - 1]!.push(inner);
    } else {
      word += c;
    }
  }
  flush();
  if (stack.length > 1) throw new LogoError("missing ']'");
  return stack[0]!;
}

/**
 * True while the input so far needs another line: a "[" is still open, or
 * the last line ends with "~". The console then shows the "~" prompt.
 */
export function incomplete(text: string): boolean {
  let depth = 0;
  let last = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === ";") {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (c === "\n") {
      last = "";
    } else if (!isSpace(c)) {
      if (c === "[") depth++;
      else if (c === "]") depth--;
      last = c;
    }
  }
  return depth > 0 || last === "~";
}
