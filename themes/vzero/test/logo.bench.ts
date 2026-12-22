/**
 * Logo interpreter benchmarks (`make bench`; ROADMAP.md, Phase 4): the
 * numbers that decide what to optimise, before anything is. Plain Node, like
 * the tests, through the same Interpreter API the console uses (time slices
 * aside: step() gets unlimited time, and drawing events are drained as the
 * console's sheet would consume them).
 *
 * Each benchmark first checks a known answer, so an optimisation that breaks
 * it fails here instead of looking fast. Benchmarks with two sizes (n and
 * 2n) print the ratio of their fastest times (the minimum is steadier than
 * the median, which a garbage collection in a few runs can inflate): about
 * 2 means the work grows linearly, about 4 quadratically, which is what
 * the audit suspects of list recursion (BUTFIRST and FPUT copy) and of
 * deep variable lookup.
 *
 * `make bench BENCH=fib` runs only benchmarks whose names contain "fib".
 */
import { EventQueue } from "../assets/ts/logo/events.ts";
import { Interpreter } from "../assets/ts/logo/interpreter.ts";

interface Bench {
  readonly name: string;
  /** What it stresses, for reading the results. */
  readonly stresses: string;
  /** Lines typed once before timing (procedure definitions...). */
  readonly setup: string;
  /** A line and what it must print, checked once before timing. */
  readonly verify: readonly [line: string, output: string];
  /** The line timed, for problem size n. */
  readonly run: (n: number) => string;
  /** One size, or two (n, 2n) to measure growth. */
  readonly sizes: readonly number[];
}

const BENCHES: readonly Bench[] = [
  {
    name: "fib",
    stresses: "non-tail calls, arithmetic",
    setup: "to fib :n\nif :n < 2 [output :n]\noutput (fib :n - 1) + (fib :n - 2)\nend",
    verify: ["print fib 15", "610"],
    run: (n) => `ignore fib ${n}`,
    sizes: [20],
  },
  {
    name: "ackermann",
    stresses: "deep non-tail and tail calls",
    setup: "to ack :m :n\nif :m = 0 [output :n + 1]\nif :n = 0 [output ack :m - 1 1]\noutput ack :m - 1 ack :m :n - 1\nend",
    verify: ["print ack 2 3", "9"],
    run: (n) => `ignore ack 2 ${n}`,
    sizes: [150],
  },
  {
    name: "tail-loop",
    stresses: "tail calls in constant space",
    setup: "to countdown :n\nif :n = 0 [output \"done]\noutput countdown :n - 1\nend",
    verify: ["print countdown 10", "done"],
    run: (n) => `ignore countdown ${n}`,
    sizes: [100_000],
  },
  {
    name: "repeat-sum",
    stresses: "instruction dispatch, global variables",
    setup: "",
    verify: ['make "s 0 repeat 10 [make "s :s + repcount] print :s', "55"],
    run: (n) => `make "s 0 repeat ${n} [make "s :s + repcount]`,
    sizes: [100_000],
  },
  {
    name: "for-sum",
    stresses: "FOR's driver, a loop variable",
    setup: "",
    verify: ['make "s 0 for [i 1 10] [make "s :s + :i] print :s', "55"],
    run: (n) => `make "s 0 for [i 1 ${n}] [make "s :s + :i]`,
    sizes: [100_000],
  },
  {
    name: "sieve",
    stresses: "arrays, nested FOR, IF",
    setup: [
      "to sieve :n",
      'localmake "flags (array :n 1)',
      'for [i 2 :n] [setitem :i :flags "true]',
      'localmake "count 0',
      'for [i 2 :n] [if item :i :flags [make "count :count + 1 for (list "j :i * :i :n :i) [setitem :j :flags "false]]]',
      "output :count",
      "end",
    ].join("\n"),
    verify: ["print sieve 100", "25"],
    run: (n) => `ignore sieve ${n}`,
    sizes: [20_000],
  },
  {
    name: "list-length",
    stresses: "recursion over BUTFIRST",
    setup: "to len :l\nif emptyp :l [output 0]\noutput 1 + len bf :l\nend",
    verify: ["print len [a b c]", "3"],
    run: (n) => `ignore len iseq 1 ${n}`,
    sizes: [2000, 4000],
  },
  {
    name: "list-build",
    stresses: "building a list with FPUT",
    setup: "to build :n :acc\nif :n = 0 [output :acc]\noutput build :n - 1 fput :n :acc\nend",
    verify: ["show build 3 []", "[1 2 3]"],
    run: (n) => `ignore build ${n} []`,
    sizes: [5000, 10_000],
  },
  {
    name: "deep-global",
    stresses: "a global read at every level of deep recursion",
    setup: 'make "g 1\nto deep :n\nif :n = 0 [output 0]\noutput :g + deep :n - 1\nend',
    verify: ["print deep 10", "10"],
    run: (n) => `ignore deep ${n}`,
    sizes: [2000, 4000],
  },
  {
    name: "tree",
    stresses: "drawing events, recursion",
    setup: "to tree :size :depth\nif :depth = 0 [stop]\nfd :size lt 30\ntree :size * 0.7 :depth - 1\nrt 60\ntree :size * 0.7 :depth - 1\nlt 30 bk :size\nend",
    verify: ["cs tree 50 3 print (round xcor) + (round ycor) + heading", "0"],
    run: (n) => `cs tree 50 ${n}`,
    sizes: [12],
  },
  {
    name: "case-loop",
    stresses: "CASE and COND clauses (the parse cache)",
    setup: "",
    verify: ['print case 4 [[[1 2] "a] [[3 4] "b] [else "c]]', "b"],
    run: (n) =>
      `repeat ${n} [ignore case modulo repcount 3 [[[0] "a] [[1] "b] [else "c]] ignore cond [[[repcount < 0] 1] [else 2]]]`,
    sizes: [20_000],
  },
  {
    name: "templates",
    stresses: "APPLY with named-slot and explicit-slot templates",
    setup: "",
    verify: ["print apply [[x] :x * 2] [21]", "42"],
    run: (n) => `repeat ${n} [ignore apply [[x] :x * 2] (list repcount) ignore invoke [? + 1] repcount]`,
    sizes: [20_000],
  },
  {
    name: "word-build",
    stresses: "growing a word with WORD",
    setup: "",
    verify: ['make "w "a repeat 3 [make "w word :w "b] print :w', "abbb"],
    run: (n) => `make "w " repeat ${n} [make "w word :w "x]`,
    sizes: [5000, 10_000],
  },
  {
    name: "remdup",
    stresses: "REMDUP of words",
    setup: "",
    verify: ["show remdup [a b a c]", "[b a c]"],
    run: (n) => `ignore remdup iseq 1 ${n}`,
    sizes: [1000, 2000],
  },
];

const WARMUP = 2;
const MIN_RUNS = 5;
const MAX_RUNS = 30;
/** Timed runs stop after this long, once MIN_RUNS are done. */
const BUDGET_MS = 1500;

class Session {
  private readonly events = new EventQueue();
  /** A bounded queue, drained as it fills, as the console's sheet does. */
  readonly vm = new Interpreter({ events: this.events, maxQueue: 4096, bye: () => {} });

  /** Runs a line to the end; returns what it printed. Throws on a Logo error. */
  line(src: string): string[] {
    const out: string[] = [];
    this.vm.submitLine(src);
    while (this.vm.step(Infinity) !== "idle") this.take(out);
    this.take(out);
    return out;
  }

  private take(out: string[]): void {
    for (const e of this.events.drain()) {
      if (e.t !== "print") continue;
      if (e.kind === "error") throw new Error(`Logo error: ${e.text}`);
      if (e.kind === "out") out.push(e.text);
    }
  }
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function time(session: Session, src: string): number[] {
  for (let i = 0; i < WARMUP; i++) session.line(src);
  const times: number[] = [];
  const start = performance.now();
  while (times.length < MIN_RUNS || (times.length < MAX_RUNS && performance.now() - start < BUDGET_MS)) {
    const t0 = performance.now();
    session.line(src);
    times.push(performance.now() - t0);
  }
  return times;
}

/**
 * `--budget` (`make bench-budget`, run by both CIs): fail on a regression
 * no timing noise can cause. Each n/2n pair's ratio must stay under
 * MAX_RATIO (about 2 is linear, 4 quadratic), checked only where the 2n run
 * takes at least RATIO_MIN_MS (smaller times are too noisy to divide); and
 * every run's fastest time must stay under 10x its baseline (ROADMAP.md,
 * Phase 4, after the list and scope work), with a 20 ms floor.
 */
const MAX_RATIO = 3;
/** word-build measured 2.7 at baseline: V8's rope strings, not a quadratic path. */
const RATIO_OVERRIDE: Readonly<Record<string, number>> = { "word-build": 3.5 };
const RATIO_MIN_MS = 1;
const BASELINE_MS: Readonly<Record<string, number>> = {
  fib: 10.1, ackermann: 26, "tail-loop": 40.9, "repeat-sum": 16.7, "for-sum": 23.3, sieve: 17.9,
  "list-length": 1.9, "list-build": 5.1, "deep-global": 1.9, tree: 7.6, "case-loop": 16.1,
  templates: 16.4, "word-build": 3.9, remdup: 0.18,
};
const ceiling = (name: string): number => Math.max(20, 10 * (BASELINE_MS[name] ?? Infinity));
const budget = process.argv.includes("--budget");
const overBudget: string[] = [];

const filters = process.argv.slice(2).filter((a) => a !== "" && a !== "--budget");
const chosen = BENCHES.filter((b) => filters.length === 0 || filters.some((f) => b.name.includes(f)));
const ms = (x: number): string => x.toFixed(x < 10 ? 2 : 1);
const row = (cells: readonly string[]): string =>
  [cells[0]!.padEnd(12), cells[1]!.padStart(7), cells[2]!.padStart(10), cells[3]!.padStart(10), cells[4]!.padStart(5), cells[5]!.padStart(6), `  ${cells[6]}`].join(" ");

console.log(row(["benchmark", "n", "median ms", "min ms", "runs", "ratio", "stresses"]));
let failed = false;
for (const b of chosen) {
  const session = new Session();
  try {
    for (const l of b.setup.split("\n")) if (l !== "") session.line(l);
    const got = session.line(b.verify[0]).join("\n");
    if (got !== b.verify[1]) throw new Error(`${b.verify[0]} printed ${JSON.stringify(got)}, expected ${JSON.stringify(b.verify[1])}`);
    let previous = 0; // the last size's fastest time
    for (const n of b.sizes) {
      const times = time(session, b.run(n));
      const fastest = Math.min(...times);
      const ratio = previous > 0 ? (fastest / previous).toFixed(1) : "";
      console.log(row([b.name, String(n), ms(median(times)), ms(fastest), String(times.length), ratio, previous > 0 ? "" : b.stresses]));
      if (budget) {
        if (fastest > ceiling(b.name)) overBudget.push(`${b.name} ${n}: ${ms(fastest)} ms, over ${ms(ceiling(b.name))}`);
        const limit = RATIO_OVERRIDE[b.name] ?? MAX_RATIO;
        if (previous > 0 && fastest >= RATIO_MIN_MS && fastest / previous >= limit) {
          overBudget.push(`${b.name} ${n}: grew ${(fastest / previous).toFixed(1)}x for 2n, limit ${limit}`);
        }
      }
      previous = fastest;
    }
  } catch (e) {
    failed = true;
    console.log(`FAIL ${b.name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
if (chosen.length === 0) console.log(`No benchmark matches ${filters.join(" ")}`);
for (const o of overBudget) console.log(`OVER BUDGET ${o}`);
if (budget) console.log(overBudget.length === 0 ? "bench budget: ok" : `bench budget: ${overBudget.length} over`);
process.exitCode = failed || chosen.length === 0 || overBudget.length > 0 ? 1 : 0;
