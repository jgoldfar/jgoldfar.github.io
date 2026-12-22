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
 * "ERROR, then prints any error in our transcript's form ("! message in
 * proc", then "! [line]"). TO...END definitions pass through as typed.
 * Our "~" lines ("f defined", HELP) are console information, not
 * compared. Cases using what only we have (the console, the screen size,
 * random numbers, which come from different generators) are skipped.
 *
 * Exit status 1 if any case differs, so the report is honest; CI decides
 * whether that fails the build (it doesn't, for now: Bitbucket runs it as
 * `make conformance || true`).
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
      // On lines of their own, so a comment can't swallow the bracket.
      lines.push('catch "error [', text, "]", "conformance.report");
    }
  }
  if (chunk.length > 0) lines.push(...chunk);
  lines.push("setwrite []", `close "${out}`, "bye", "");
  return lines.join("\n");
}

function ucblogo(src: string, id: string): { lines: string[] | null; detail: string } {
  const file = `${dir}/${id}.lg`;
  const out = `${dir}/${id}.out`;
  writeFileSync(file, driver(src, out));
  writeFileSync(out, "");
  const r = spawnSync(command[0]!, [...command.slice(1), file], { cwd: dir, input: "", encoding: "utf8", timeout: 10_000 });
  if (r.error) return { lines: null, detail: String(r.error) };
  const text = readFileSync(out, "utf8");
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return { lines, detail: r.stderr.trim().split("\n").slice(-2).join(" | ") };
}

const ours = (expected: readonly string[]): string[] => expected.filter((l) => !l.startsWith("~ "));

const corpusPath = process.argv[2];
if (!corpusPath) throw new Error("usage: node conformance.js corpus.json");
const corpus = JSON.parse(readFileSync(corpusPath, "utf8")) as Case[];

let same = 0;
let skipped = 0;
const differ: string[] = [];
let n = 0;
const probe = ucblogo('print "ready', "probe");
if (probe.lines?.[0] !== "ready") {
  console.log(`conformance: couldn't run UCBLogo (${command.join(" ")}): ${probe.detail || "no output"}`);
  process.exitCode = 1;
} else {
  for (const c of corpus) {
    if (SKIP.test(c.src)) {
      skipped++;
      continue;
    }
    const want = ours(c.expected);
    const got = ucblogo(c.src, `c${n++}`);
    if (got.lines !== null && JSON.stringify(got.lines) === JSON.stringify(want)) {
      same++;
    } else {
      differ.push(
        `DIFFERS ${c.group}: ${c.name}\n  source    ${JSON.stringify(c.src)}\n  ours      ${JSON.stringify(want)}\n  UCBLogo   ${
          got.lines === null ? `(failed: ${got.detail})` : JSON.stringify(got.lines)
        }`,
      );
    }
  }
  for (const d of differ) console.log(d);
  console.log(`conformance: ${same} same as UCBLogo, ${differ.length} differ, ${skipped} skipped`);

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
