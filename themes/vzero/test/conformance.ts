/**
 * `make conformance`: the test corpus (every transcript case in
 * logo.test.ts, written out through $LOGO_CORPUS) run under real UCBLogo,
 * and the outputs compared; then a few of `make bench`'s programs timed
 * under both. Bitbucket CI runs it report-only (Debian packages ucblogo);
 * locally it needs ucblogo installed. ROADMAP.md, Phase 6.
 *
 *   node conformance.js corpus.json        (needs an X display: DISPLAY, or Xvfb in CI)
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
 *    It's run once more with the driver typed on UCBLogo's standard input
 *    (where an error is printed and the next line read), and both runs'
 *    terminal output is reported, for what UCBLogo said.
 *  - skipped: what only we have (the console, the screen size, random
 *    numbers from another generator); SCREEN lists the cases whose result
 *    depends on the screen's size, which under xvfb is UCBLogo's window.
 *  - differs: anything else, reported with the first line that differs and
 *    anything UCBLogo wrote to its terminal. Exit status 1 if any case
 *    differs, so the report is honest; Bitbucket runs it report-only.
 *
 * For insight beyond the log:
 *  - CONFORMANCE_REPORT=dir: report.json (every case not the same, with
 *    both outputs and the terminal's) and each one's driver, c12.lg, to
 *    run by hand. Bitbucket keeps it as an artifact.
 *  - CONFORMANCE_ONLY=pattern: only the cases (and probes, "probe: ...")
 *    whose "group: name" match; no timing.
 *  - A second argument, test/conformance-probes.logo: questions for
 *    UCBLogo, run under both and printed side by side, never a failure.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

/**
 * UCBLOGO: the command, as words ("ucblogo"). It needs an X display; CI
 * starts one Xvfb for the whole run and sets DISPLAY, rather than an
 * `xvfb-run` per case, whose own children a timeout's kill doesn't reach.
 */
const command = (process.env.UCBLOGO ?? "ucblogo").split(" ").filter((s) => s !== "");
/**
 * UCBLOGO_MEMORY_MB: each UCBLogo run's address-space cap (ulimit -v), so
 * a case without our limits (iseq 1 1e9, unbounded recursion) stops at
 * "out of space" instead of filling the CI machine.
 */
const MEMORY_KB = Math.round(Number(process.env.UCBLOGO_MEMORY_MB || 768) * 1024);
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

/**
 * A case's source as a file for UCBLogo: instruction lines (as typed)
 * wrapped, definitions as is. Output goes to `out`, a file name relative to
 * the working directory, so a driver kept in the report runs anywhere.
 */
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

interface Run {
  /** What the case printed, through SETWRITE: compared with ours. */
  readonly lines: string[];
  readonly timedOut: boolean;
  /** UCBLogo's terminal (stdout and stderr): its own messages, such as an error outside any CATCH. */
  readonly console: string[];
  readonly detail: string;
}

/** Terminal output without the banner, prompts and blank lines. */
function consoleLines(stdout: string | undefined, stderr: string | undefined): string[] {
  return `${stdout ?? ""}\n${stderr ?? ""}`
    .split("\n")
    .map((l) => l.replace(/^(?:[?>] )+/, "").trimEnd())
    .filter((l) => l !== "" && !/^Welcome to Berkeley Logo/i.test(l));
}

/**
 * Runs a case's driver under UCBLogo: as a file named on the command line
 * (the comparison), or typed on its standard input (the diagnostic rerun of
 * a case that timed out: at a prompt, an error outside any CATCH is printed
 * and the next line read, where loading a file would stop at it).
 */
function ucblogo(src: string, id: string, viaStdin = false, timeout = 10_000): Run {
  const text = driver(src, `${id}.out`);
  writeFileSync(`${dir}/${id}.lg`, text);
  writeFileSync(`${dir}/${id}.out`, "");
  const args = viaStdin ? command : [...command, `${id}.lg`];
  // Under sh only to set the memory cap: `exec` makes UCBLogo the process
  // spawnSync started, so a timeout's SIGKILL reaches it, not a wrapper
  // that would leave it running (and growing) in the background.
  const r = spawnSync("sh", ["-c", `ulimit -v ${MEMORY_KB} 2>/dev/null; exec "$@"`, "sh", ...args], {
    cwd: dir,
    input: viaStdin ? text : "",
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
    maxBuffer: 16 * 1024 * 1024,
  });
  const lines = readFileSync(`${dir}/${id}.out`, "utf8").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return { lines, timedOut: r.error !== undefined, console: consoleLines(r.stdout, r.stderr), detail: r.error ? String(r.error) : "" };
}

/** Our transcript of a source, as the tests make it, without the "~" lines. */
function oursOf(src: string): string[] {
  const events = new EventQueue();
  const vm = new Interpreter({ events, maxQueue: Infinity, bye: () => {} });
  for (const line of src.split("\n")) {
    vm.submitLine(line);
    while (vm.step(Infinity) !== "idle") {
      // unlimited time and queue: one call finishes
    }
  }
  const mark = { out: "", error: "! ", info: "~ ", echo: "| " } as const;
  return events.drain().flatMap((e) => (e.t === "print" && e.kind !== "info" ? [mark[e.kind] + e.text] : []));
}

const ours = (expected: readonly string[]): string[] => expected.filter((l) => !l.startsWith("~ "));
/** "I don't know how  to" (UCBLogo's) and ours compare equal. */
const normalLine = (l: string): string => (l.startsWith("!") ? l.replace(/ {2,}/g, " ") : l);
const normal = (lines: readonly string[]): string => JSON.stringify(lines.map(normalLine));
/** A report line, cut short: a deep list can print as megabytes of brackets. */
const brief = (v: unknown): string => {
  const s = JSON.stringify(v);
  return s.length > 300 ? `${s.slice(0, 300)}... (${s.length} characters)` : s;
};
/** Where two transcripts part, for the report: "line 2: ours "x", UCBLogo "y"". */
function firstDifference(a: readonly string[], b: readonly string[]): string {
  let i = 0;
  while (i < a.length && i < b.length && normalLine(a[i]!) === normalLine(b[i]!)) i++;
  const at = (l: string | undefined): string => (l === undefined ? "(nothing)" : brief(l));
  return `line ${i + 1}: ours ${at(a[i])}, UCBLogo ${at(b[i])}`;
}

const corpusPath = process.argv[2];
if (!corpusPath) throw new Error("usage: node conformance.js corpus.json [probes.logo]");
const corpus = JSON.parse(readFileSync(corpusPath, "utf8")) as Case[];
const probesPath = process.argv[3];
/** CONFORMANCE_ONLY: a pattern; only cases whose "group: name" match it run (and no timing). */
const only = process.env.CONFORMANCE_ONLY ? new RegExp(process.env.CONFORMANCE_ONLY, "i") : null;
/** CONFORMANCE_REPORT: a directory for report.json and the drivers of every case not the same. */
const reportDir = process.env.CONFORMANCE_REPORT;
if (reportDir) mkdirSync(reportDir, { recursive: true });
const report: Record<string, unknown>[] = [];
/** Records a case for report.json, with a copy of its driver to run by hand (`ucblogo c12.lg`). */
function keep(entry: Record<string, unknown>, ...ids: string[]): void {
  report.push({ ...entry, drivers: ids.map((id) => `${id}.lg`) });
  if (reportDir) for (const id of ids) writeFileSync(`${reportDir}/${id}.lg`, readFileSync(`${dir}/${id}.lg`, "utf8"));
}
const indent = (lines: readonly string[]): string => lines.map((l) => `\n            ${brief(l)}`).join("") || " (nothing)";

let same = 0;
let skipped = 0;
let accepted = 0;
const differ: string[] = [];
const timedOut: string[] = [];
const nowSame: string[] = [];
let n = 0;
const probe = ucblogo('print "ready', "probe");
if (probe.lines[0] !== "ready") {
  console.log(`conformance: couldn't run UCBLogo (${command.join(" ")}): ${probe.detail || probe.console.slice(-2).join(" | ") || "no output"}`);
  process.exitCode = 1;
} else {
  for (const c of corpus) {
    const key = `${c.group}: ${c.name}`;
    if (only && !only.test(key)) continue;
    if (SKIP.test(c.src) || SCREEN.has(key)) {
      skipped++;
      continue;
    }
    const id = `c${n++}`;
    const want = ours(c.expected);
    const got = ucblogo(c.src, id);
    const match = !got.timedOut && normal(got.lines) === normal(want);
    const reason = ACCEPTED.get(key);
    if (match) {
      same++;
      if (reason !== undefined) nowSame.push(key);
      continue;
    }
    if (got.timedOut) {
      const again = ucblogo(c.src, `${id}-stdin`, true, 5_000);
      timedOut.push(
        `TIMED OUT ${key}${reason ? ` (accepted: ${reason})` : ""}  [${id}.lg]\n  source    ${brief(c.src)}\n  ours      ${brief(want)}` +
          `\n  UCBLogo   ${brief(got.lines)} before ${got.detail}\n  console  ${indent(got.console.slice(-6))}` +
          `\n  typed in  ${again.timedOut ? "(timed out too) " : ""}${brief(again.lines)}\n  console  ${indent(again.console.slice(-6))}`,
      );
      keep({ status: "timed out", key, src: c.src, ours: want, ucblogo: got.lines, console: got.console, typedIn: { lines: again.lines, console: again.console, timedOut: again.timedOut }, accepted: reason }, id, `${id}-stdin`);
    } else if (reason !== undefined) {
      accepted++;
      keep({ status: "accepted", key, src: c.src, ours: want, ucblogo: got.lines, console: got.console, accepted: reason }, id);
    } else {
      differ.push(
        `DIFFERS ${key}  [${id}.lg]\n  source    ${brief(c.src)}\n  ours      ${brief(want)}\n  UCBLogo   ${brief(got.lines)}\n  first     ${firstDifference(want, got.lines)}` +
          (got.console.length > 0 ? `\n  console  ${indent(got.console.slice(-6))}` : ""),
      );
      keep({ status: "differs", key, src: c.src, ours: want, ucblogo: got.lines, console: got.console }, id);
    }
  }
  for (const d of differ) console.log(d);
  for (const t of timedOut) console.log(t);
  for (const k of nowSame) console.log(`NOW SAME ${k}: take it out of ACCEPTED (test/conformance.ts) and LOGO-DEVIATIONS.md`);
  console.log(
    `conformance: ${same} same as UCBLogo, ${differ.length} differ, ${accepted} accepted differences, ${timedOut.length} timed out, ${skipped} skipped`,
  );

  // Probes (test/conformance-probes.logo): questions for UCBLogo, not
  // tests. Each runs under both and is printed side by side, never failing
  // the run; once answered, a probe becomes a test case or an entry in
  // LOGO-DEVIATIONS.md, and leaves the file.
  if (probesPath) {
    const blocks = readFileSync(probesPath, "utf8").split(/^;;; /m).slice(1);
    for (const block of blocks) {
      const [title, ...body] = block.split("\n");
      const src = body.join("\n").trim();
      if (src === "" || (only && !only.test(`probe: ${title}`))) continue;
      const id = `p${n++}`;
      const mine = oursOf(src);
      const theirs = ucblogo(src, id);
      const verdict = theirs.timedOut ? "timed out" : normal(mine) === normal(theirs.lines) ? "same" : "differs";
      console.log(
        `PROBE ${title!.trim()}: ${verdict}  [${id}.lg]\n  source    ${brief(src)}\n  ours      ${brief(mine)}\n  UCBLogo   ${brief(theirs.lines)}` +
          (theirs.console.length > 0 ? `\n  console  ${indent(theirs.console.slice(-6))}` : ""),
      );
      keep({ status: `probe, ${verdict}`, key: `probe: ${title!.trim()}`, src, ours: mine, ucblogo: theirs.lines, console: theirs.console }, id);
    }
  }
  if (reportDir) {
    writeFileSync(`${reportDir}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`conformance: report.json and drivers in ${reportDir}`);
  }

  // Timing: the same programs under both, on this machine. UCBLogo has no
  // clock, so it's timed from outside: a run with the work less one without.
  const benches: readonly (readonly [name: string, setup: string, run: string])[] = only ? [] : [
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
  if (benches.length > 0) console.log("timing (fastest of 3, ms):  ours  UCBLogo");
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
