/**
 * `make conformance`: the test corpus (every transcript case in
 * logo.test.ts, written out through $LOGO_CORPUS) run under real UCBLogo,
 * and the outputs compared; then a few of `make bench`'s programs timed
 * under both. Bitbucket CI runs it report-only (Debian packages ucblogo);
 * locally it needs ucblogo installed. ROADMAP.md, Phase 6.
 *
 *   node conformance.js corpus.json        (UCBLOGO="xvfb-run -a ucblogo" to wrap it)
 *
 * Each case becomes a Logo file that UCBLogo runs and quits: PRINT output
 * goes to a file (SETWRITE), since the graphical UCBLogo may write to its
 * own window rather than stdout, and each typed line runs inside CATCH
 * "ERROR. If that CATCH stopped the line, the error is printed in our
 * transcript's form ("! message in proc", then "! [line]"); an error the
 * case caught itself is left for its own ERROR. TO...END definitions pass
 * through as typed. The harness's own names are buried, so POTS, CONTENTS
 * and ERALL don't see them. Our "~" lines ("f defined", HELP) are console
 * information, not compared, and runs of spaces in error messages count
 * as one (UCBLogo writes "I don't know how  to").
 *
 * Each case ends up as one of:
 *  - same: UCBLogo printed what we do.
 *  - accepted: a known difference, in ACCEPTED with the reason
 *    (LOGO-DEVIATIONS.md has them all). Reported if it starts matching,
 *    so the list can shrink.
 *  - timed out: UCBLogo didn't finish. An error outside any CATCH (a bad
 *    TO line, a stray "]", THROW "TOPLEVEL) stops its file and leaves it
 *    waiting at its window; some cases are slow by design (our limits).
 *  - skipped: what only we have (the console, the screen size, random
 *    numbers from another generator); SCREEN lists the cases whose result
 *    depends on the screen's size, which under xvfb is UCBLogo's window.
 *  - differs: anything else. Exit status 1 if any case differs, so the
 *    report is honest; Bitbucket runs it report-only for now.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { EventQueue } from "../assets/ts/logo/events.ts";
import { Interpreter } from "../assets/ts/logo/interpreter.ts";
import { incomplete, lineHead } from "../assets/ts/logo/reader.ts";

interface Case {
  readonly group: string;
  readonly name: string;
  readonly src: string;
  readonly expected: readonly string[];
}

/** Ours alone, or not comparable (another generator, the console, timing). */
const SKIP = /\b(help|bye|wait|forever|random|pick|rerandom|setscreensize|screensize|share|readword|readlist)\b/i;

/** Cases whose positions depend on the screen's size: ours is 300 x 300, UCBLogo's is its window. */
const SCREEN = new Set([
  "cases: wrap at the right edge",
  "cases: wrap several times",
  "cases: fence stops at the edge",
  "cases: wrap brings the turtle back",
  "cases: fence refuses a turtle outside",
  "cases: a long slanted move finishes on screen",
  "cases: scrunch moves the edge",
  "graphics: wrap at the left edge",
  "graphics: wrap at the bottom",
  // Not the screen, but likewise the harness's doing, not a difference:
  // UCBLogo's TEST doesn't outlive the CATCH each line runs in (the "on
  // one line" case compares TEST itself), and its BURIED lists the
  // harness's names and its own system variables.
  "phase2: test and iftrue",
  "jslogoCases: iftrue outputs",
  "workspace: bury",
]);

const LIBRARY = "UCBLogo's error comes from inside its library procedure (ours is a primitive)";
const CLEARER = "our error is clearer than UCBLogo's";
const COLOURS = "colours: our defaults, exact values, range checks";
const LIMIT = "a limit of ours, so the page can't freeze";

/**
 * Known differences, by "group: name", with the reason; each is in
 * LOGO-DEVIATIONS.md. Triaged from the first Bitbucket report (Dec 2026).
 */
const ACCEPTED = new Map<string, string>([
  ["cases: not enough inputs to an operator", CLEARER],
  ["cases: too much inside parentheses", CLEARER],
  ["cases: sqrt of negative", "UCBLogo prints -nan"],
  ["cases: default pen colour", COLOURS],
  ["cases: pen colour by rgb", COLOURS],
  ["cases: pen colour index too big", COLOURS],
  ["cases: pen colour rgb out of range", COLOURS],
  ["cases: palette standard colour", COLOURS],
  ["cases: setpalette", COLOURS],
  ["cases: setpalette keeps 0-7", COLOURS],
  ["cases: unset palette entry is black", COLOURS],
  ["cases: default background", COLOURS],
  ["graphics: a palette colour by number", COLOURS],
  ["cases: scrunch must be positive", "we refuse a scrunch UCBLogo accepts"],
  ["phase2: while needs true or false", LIBRARY],
  ["phase2: ? outside a template", CLEARER],
  ["phase5: # outside a template", CLEARER],
  ["jslogoCases: run with no output", CLEARER],
  ["jslogoCases: if without output", CLEARER],
  ["jslogoCases: for step with no value", LIBRARY],
  ["jslogoCases: mditem out of bounds", LIBRARY],
  ["jslogoCases: mdsetitem refuses a circular array", LIBRARY],
  ["jslogoCases: mdsetitem needs arrays", LIBRARY],
  ["jslogoCases: template errors", LIBRARY],
  ["phase5: map lengths differ", LIBRARY],
  ["phase5: map needs a value", LIBRARY],
  ["phase5: filter needs true or false", LIBRARY],
  ["phase5: reduce of nothing", LIBRARY],
  ["phase5: foreach rejects a value", LIBRARY],
  ["phase5: backquote needs a value", LIBRARY],
  ["phase5: mditem out of range", LIBRARY],
  ["phase5: mdsetitem refuses a cycle", LIBRARY],
  ["macros: map refuses an array", LIBRARY],
  ["phase5: runparse unary minus", "UCBLogo writes 0 -- :x"],
  ["cases: redefinition with fewer inputs reparses callers", "UCBLogo doesn't say which procedure the value was left in"],
  ["hardening: redefined with more inputs","UCBLogo keeps the inputs it counted when the line was first read"],
  ["hardening: redefined with fewer inputs", "UCBLogo keeps the inputs it counted when the line was first read"],
  ["macros: .macro inside a line", "we refuse the line before running any of it"],
  ["jslogoCases: form rounds and pads", "TYPE's output ends with the typed line, at the console"],
  ["workspace: pons", "UCBLogo writes Make, in its hash table's order"],
  ["workspace: po of variables and property lists", "UCBLogo writes Make and Pprop"],
  ["hardening: iseq cap", LIMIT],
  ["hardening: iseq past safe integers", LIMIT],
  ["hardening: iseq at the cap", LIMIT],
  ["hardening: rseq cap", LIMIT],
  ["hardening: array cap", LIMIT],
  ["hardening: form width cap", LIMIT],
  ["hardening: setitem searches shared lists once", LIMIT],
  ["hardening: printing too deep a list", LIMIT],
  ["hardening: engine limits can be caught", LIMIT],
  ["phase2: non-tail recursion still overflows", LIMIT],
]);

const command = (process.env.UCBLOGO ?? "ucblogo").split(" ").filter((s) => s !== "");
const dir = mkdtempSync("/tmp/logo-conformance-");

const PRELUDE = [
  "to conformance.report",
  'localmake "e error',
  "if emptyp :e [stop]",
  'ifelse emptyp item 3 :e [(print "|!| item 2 :e)] [(print "|!| item 2 :e "in item 3 :e)]',
  // The offending line, for an error inside a procedure (as ours shows it).
  'if not emptyp item 3 :e [type "|! | show item 4 :e]',
  "end",
  'make "conformance.ok "true',
  'bury [[conformance.report] [conformance.ok]]',
];

/** A case's source as a file for UCBLogo: instruction lines (as typed) wrapped, definitions as is. */
function driver(src: string, out: string): string {
  const lines = [...PRELUDE, `openwrite "${out}`, `setwrite "${out}`];
  let chunk: string[] = [];
  let inDefinition = false;
  for (const line of src.split("\n")) {
    chunk.push(line);
    const text = chunk.join("\n");
    if (incomplete(text)) continue;
    chunk = [];
    const head = lineHead(text);
    if (inDefinition) {
      lines.push(text);
      if (head?.head === "end" && head.alone) inDefinition = false;
    } else if (head?.head === "to" || head?.head === ".macro") {
      lines.push(text);
      inDefinition = true;
    } else if (text.trim() !== "") {
      // On lines of their own, so a comment can't swallow the bracket. The
      // flag is set only if the line finished, so an error the case caught
      // itself stays for its own ERROR. The line is RUN as a list of its
      // own: in a list, line breaks are only spaces, so `print sum 1` would
      // otherwise take the MAKE after it as its missing input.
      lines.push(
        'make "conformance.ok "false',
        'catch "error [run [',
        text,
        "]",
        'make "conformance.ok "true',
        "]",
        "if not :conformance.ok [conformance.report]",
      );
    }
  }
  if (chunk.length > 0) lines.push(...chunk);
  lines.push("setwrite []", `close "${out}`, "bye", "");
  return lines.join("\n");
}

function ucblogo(src: string, id: string): { lines: string[]; timedOut: boolean; detail: string } {
  const file = `${dir}/${id}.lg`;
  const out = `${dir}/${id}.out`;
  writeFileSync(file, driver(src, out));
  writeFileSync(out, "");
  const r = spawnSync(command[0]!, [...command.slice(1), file], { cwd: dir, input: "", encoding: "utf8", timeout: 10_000 });
  const lines = readFileSync(out, "utf8").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return { lines, timedOut: r.error !== undefined, detail: r.error ? String(r.error) : (r.stderr ?? "").trim().split("\n").slice(-2).join(" | ") };
}

const ours = (expected: readonly string[]): string[] => expected.filter((l) => !l.startsWith("~ "));
/** "I don't know how  to" (UCBLogo's) and ours compare equal. */
const normal = (lines: readonly string[]): string => JSON.stringify(lines.map((l) => (l.startsWith("!") ? l.replace(/ {2,}/g, " ") : l)));
/** A report line, cut short: a deep list can print as megabytes of brackets. */
const brief = (v: unknown): string => {
  const s = JSON.stringify(v);
  return s.length > 300 ? `${s.slice(0, 300)}... (${s.length} characters)` : s;
};

const corpusPath = process.argv[2];
if (!corpusPath) throw new Error("usage: node conformance.js corpus.json");
const corpus = JSON.parse(readFileSync(corpusPath, "utf8")) as Case[];

let same = 0;
let skipped = 0;
let accepted = 0;
const differ: string[] = [];
const timedOut: string[] = [];
const nowSame: string[] = [];
let n = 0;
const probe = ucblogo('print "ready', "probe");
if (probe.lines[0] !== "ready") {
  console.log(`conformance: couldn't run UCBLogo (${command.join(" ")}): ${probe.detail || "no output"}`);
  process.exitCode = 1;
} else {
  for (const c of corpus) {
    const key = `${c.group}: ${c.name}`;
    if (SKIP.test(c.src) || SCREEN.has(key)) {
      skipped++;
      continue;
    }
    const want = ours(c.expected);
    const got = ucblogo(c.src, `c${n++}`);
    const match = !got.timedOut && normal(got.lines) === normal(want);
    const reason = ACCEPTED.get(key);
    if (match) {
      same++;
      if (reason !== undefined) nowSame.push(key);
    } else if (got.timedOut) {
      timedOut.push(`TIMED OUT ${key}${reason ? ` (accepted: ${reason})` : ""}\n  source    ${brief(c.src)}\n  UCBLogo   ${brief(got.lines)} before ${got.detail}`);
    } else if (reason !== undefined) {
      accepted++;
    } else {
      differ.push(`DIFFERS ${key}\n  source    ${brief(c.src)}\n  ours      ${brief(want)}\n  UCBLogo   ${brief(got.lines)}`);
    }
  }
  for (const d of differ) console.log(d);
  for (const t of timedOut) console.log(t);
  for (const k of nowSame) console.log(`NOW SAME ${k}: take it out of ACCEPTED (test/conformance.ts) and LOGO-DEVIATIONS.md`);
  console.log(
    `conformance: ${same} same as UCBLogo, ${differ.length} differ, ${accepted} accepted differences, ${timedOut.length} timed out, ${skipped} skipped`,
  );

  // Timing: the same programs under both, on this machine. UCBLogo has no
  // clock, so it's timed from outside: a run with the work less one without.
  const benches: readonly (readonly [name: string, setup: string, run: string])[] = [
    ["fib 20", "to fib :n\nif :n < 2 [output :n]\noutput (fib :n - 1) + (fib :n - 2)\nend", "ignore fib 20"],
    ["ackermann 2 150", "to ack :m :n\nif :m = 0 [output :n + 1]\nif :n = 0 [output ack :m - 1 1]\noutput ack :m - 1 ack :m :n - 1\nend", "ignore ack 2 150"],
    ["tail-loop 100000", 'to countdown :n\nif :n = 0 [output "done]\noutput countdown :n - 1\nend', "ignore countdown 100000"],
    ["repeat-sum 100000", "", 'make "s 0 repeat 100000 [make "s :s + repcount]'],
  ];
  const wall = (src: string, id: string): number => {
    const t0 = performance.now();
    ucblogo(src, id);
    return performance.now() - t0;
  };
  console.log("timing (fastest of 3, ms):  ours  UCBLogo");
  for (const [name, setup, run] of benches) {
    const base = Math.min(...[0, 1, 2].map((i) => wall(setup, `b${n}-base${i}`)));
    const full = Math.min(...[0, 1, 2].map((i) => wall(`${setup}\n${run}`, `b${n}-full${i}`)));
    n++;
    const events = new EventQueue();
    const vm = new Interpreter({ events, maxQueue: 4096, bye: () => {} });
    for (const l of setup.split("\n")) {
      if (l === "") continue;
      vm.submitLine(l);
      while (vm.step(Infinity) !== "idle") events.drain();
    }
    let mine = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      vm.submitLine(run);
      while (vm.step(Infinity) !== "idle") events.drain();
      mine = Math.min(mine, performance.now() - t0);
      events.drain();
    }
    console.log(`  ${name.padEnd(20)} ${mine.toFixed(1).padStart(7)} ${Math.max(0, full - base).toFixed(1).padStart(8)}`);
  }
  process.exitCode = differ.length > 0 ? 1 : 0;
}
