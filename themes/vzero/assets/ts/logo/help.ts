/**
 * HELP. With no input, a summary that ships with the console. With a topic
 * (help "turtle) or a name (help "fd), descriptions from
 * assets/logo/help.json, which the console fetches when it opens (it's
 * kept out of the script to keep the script small); until it arrives, or
 * if it can't be loaded, HELP says so.
 *
 * help.json: topics, each mapping primitives' primary names (the first
 * name in primitives.ts) to [inputs, one sentence]. Aliases come from
 * primitives.ts, so they can't drift. A test checks that every primitive
 * has exactly one entry and that every topic in SUMMARY exists.
 */
import type { Interpreter } from "./interpreter.ts";
import type { Prim } from "./primitives.ts";

export interface Topic {
  readonly name: string;
  readonly title: string;
  readonly commands: Readonly<Record<string, readonly [inputs: string, about: string]>>;
}

export interface Docs {
  readonly topics: readonly Topic[];
}

export type DocsState = Docs | "loading" | "unavailable";

export const SUMMARY = [
  "Turtle:   fd bk lt rt  pu pd  home cs clean  setxy setpos seth  st ht",
  "Pen:      setpc setpensize  penpaint penerase penreverse  setbg  label arc",
  "Control:  repeat for while  if ifelse case cond  stop output  catch throw",
  "Data:     make local thing  print show type  first bf last bl item count",
  "          fput lput list se word  array setitem  apply invoke",
  "Define:   to square :size   (then the body lines, then)   end",
  'Details:  help "turtle (or "pen "control "words "math "logic',
  '          "variables "procedures "console) describes each command;',
  '          help "fd describes one.',
  "Stop interrupts a program; Esc or bye closes the console.",
];

/** Topic names SUMMARY mentions (for the test). */
export const SUMMARY_TOPICS = ["turtle", "pen", "control", "words", "math", "logic", "variables", "procedures", "console"];

export function help(vm: Interpreter, prims: ReadonlyMap<string, Prim>, topic: string | undefined): void {
  const say = (s: string): void => vm.print(s, "info");
  if (topic === undefined) {
    SUMMARY.forEach(say);
    return;
  }
  const key = topic.toLowerCase();
  const proc = vm.procedure(key);
  if (proc) {
    say(vm.title(proc));
    say("A procedure defined in this session (text outputs its definition).");
    return;
  }
  const docs = vm.docs;
  if (docs === "loading") {
    say("Help is still loading; try again in a moment.");
    return;
  }
  if (docs === "unavailable") {
    say("Detailed help isn't available right now. Type help for a summary.");
    return;
  }
  const t = docs.topics.find((x) => x.name === key);
  if (t) {
    say(`${t.title}:`);
    for (const [name, entry] of Object.entries(t.commands)) say(line(prims, name, entry));
    return;
  }
  const prim = prims.get(key);
  const primary = prim ? namesOf(prims, prim)[0]! : key;
  for (const x of docs.topics) {
    // Own entries only: "constructor" and "__proto__" are on every object.
    const entry = Object.hasOwn(x.commands, primary) ? x.commands[primary] : undefined;
    if (entry) {
      say(line(prims, primary, entry));
      vm.emit({ t: "example", name: primary }); // the console shows it, fetching examples the first time
      say(`(help "${x.name} lists the others in ${x.title.toLowerCase()}.)`);
      return;
    }
  }
  say(`No help available on ${topic}`);
}

/**
 * assets/logo/help-examples.txt: "name: example" per line; lines starting
 * with four spaces continue the example above; "#" alone or "# ..." is a
 * comment (so "#: ..." is the example for #).
 */
export function parseExamples(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let last = "";
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === "" || raw === "#" || raw.startsWith("# ")) continue;
    if (raw.startsWith("    ") && last !== "") {
      out.set(last, `${out.get(last)!}\n${raw.slice(4)}`);
      continue;
    }
    const at = raw.indexOf(": ");
    if (at <= 0) continue;
    last = raw.slice(0, at);
    out.set(last, raw.slice(at + 2));
  }
  return out;
}

function namesOf(prims: ReadonlyMap<string, Prim>, prim: Prim): string[] {
  const out: string[] = [];
  for (const [n, p] of prims) if (p === prim) out.push(n);
  return out;
}

/** "forward, fd distance — Moves the turtle..." */
function line(prims: ReadonlyMap<string, Prim>, name: string, [inputs, about]: readonly [string, string]): string {
  const prim = prims.get(name);
  const names = prim ? namesOf(prims, prim).join(", ") : name;
  return `${names}${inputs ? ` ${inputs}` : ""} — ${about}`;
}
