/**
 * The Logo interpreter: an explicit-stack machine over the instruction
 * arrays from parser.ts.
 *
 * Every running procedure, REPEAT, loop, CATCH, or list given to RUN/IF is
 * a Frame on a heap-allocated stack, and values live on a separate value
 * stack. Because nothing is on the JavaScript call stack between
 * instructions:
 *  - `step()` can stop after any instruction and resume later, so a program
 *    runs in time slices (the page stays responsive) and Stop always works;
 *  - recursion depth is limited by memory (MAX_DEPTH), not the JS stack;
 *  - a call in tail position replaces its caller's frame (UCBLogo's tail
 *    call guarantee): as a procedure's last instruction, including through
 *    IF/IFELSE/RUN, and as the input to OUTPUT anywhere, so recursive loops
 *    run in constant space.
 *
 * Variables are dynamically scoped, as in UCBLogo: a procedure sees its
 * callers' variables. They are shallow-bound: one table holds each name's
 * current value, so reading a variable is one lookup however deep the
 * recursion. A frame that binds names (a procedure's inputs and LOCALs,
 * FOR's variable, a named-slot template's inputs) is an "owner": it saves
 * the values it hides on the trail, an undo log, and every way frames
 * leave (`cut`) restores them. A tail call's callee takes over the caller's
 * part of the trail, so re-binding a name it already saved costs nothing
 * and recursive loops stay in constant space.
 *
 * Loops whose bodies and conditions are Logo lists (WHILE, FOR, COND...) are
 * LOOP frames driven by a small state machine (a `Driver`, primitives.ts),
 * so STOP and OUTPUT inside them leave the enclosing procedure, as they do
 * in UCBLogo, where these are macros.
 *
 * Output goes to `host.events` (events.ts). `step()` also pauses while that
 * queue holds `host.maxQueue` events, which keeps an endless drawing loop
 * in step with the screen.
 */
import type { DrawEvent, EventQueue, PrintKind } from "./events.ts";
import type { DocsState } from "./help.ts";
import { badInput, printForm, showForm } from "./format.ts";
import { callable, compile, runparse, type Arity, type CallInstr, type Instr, type Workspace } from "./parser.ts";
import { PRIMS } from "./primitives.ts";
import { incomplete, lineHead, read } from "./reader.ts";
import { Turtle } from "./turtle.ts";
import { Buried, Plists } from "./workspace.ts";
import { E, isList, isWord, listOf, LogoError, LogoList, type Datum } from "./types.ts";

export interface Host {
  readonly events: EventQueue;
  /** step() pauses while this many events are waiting to be shown. */
  readonly maxQueue: number;
  bye(): void;
}

export type StepResult = "idle" | "running" | "paused";

/** One optional input: its name and the expression for its default. */
export interface Optional {
  readonly name: string;
  readonly dflt: LogoList;
}

export interface Procedure {
  readonly name: string;
  readonly required: readonly string[];
  readonly optional: readonly Optional[];
  readonly rest: string | null;
  /** All input names, in order. */
  readonly params: readonly string[];
  readonly lines: readonly LogoList[];
  readonly arity: Arity;
  /** Per optional input, the line that gives it its default: [make "name expr...]. */
  readonly defaults: readonly LogoList[];
  /** .MACRO: its output is a list of instructions, run where it was called. */
  readonly macro: boolean;
}

/**
 * What a loop's driver asks for next:
 *  run   run this list (for its value if `expr`), then call the driver again
 *        with that value;
 *  tail  end the loop by running this list as RUN would (its value, if any,
 *        is the loop's);
 *  apply apply a template to these inputs as APPLY would, then call the
 *        driver again with its value; `index` is what # outputs meanwhile
 *        (MAP, FILTER, CASCADE...);
 *  result end the loop with this value;
 *  enter run a procedure with these inputs (a macro's body, so it isn't
 *        expanded again), then call the driver again with its output;
 *  null  end the loop, with no value.
 */
export type LoopStep =
  | { readonly run: LogoList; readonly expr: boolean }
  | { readonly tail: LogoList }
  | { readonly apply: Datum; readonly args: readonly Datum[]; readonly index: number; readonly rests?: readonly Datum[] }
  | { readonly result: Datum }
  | { readonly enter: Procedure; readonly args: readonly Datum[] }
  | null;
/** Called with the value of the last `run` (undefined if it had none, and at the start). */
export type Driver = (value: Datum | undefined) => LoopStep;

/** Where an error happened, for "... in proc" and the offending line. */
interface Place {
  readonly proc: Procedure;
  readonly line: LogoList | undefined;
}

/** "No value": what a command leaves where an output would go. */
const NOTHING: unique symbol = Symbol("nothing");
type Slot = Datum | typeof NOTHING;

/** A LOCAL variable that hasn't been given a value yet. */
const UNBOUND: unique symbol = Symbol("unbound");
type Value = Datum | typeof UNBOUND;

/** On the trail: the name had no value at all before it was bound. */
const ABSENT: unique symbol = Symbol("absent");

const TOP = 0; // a line typed at the prompt
const PROC = 1; // a user procedure, line by line
const LIST = 2; // a list run for its value (RUN, IF, IFELSE, APPLY)
const REPEAT = 3; // REPEAT and FOREVER
const LOOP = 4; // a loop with a driver (WHILE, FOR, COND...)
const CATCH = 5; // CATCH: like LIST, and THROW (or an error) unwinds to it
type Kind = typeof TOP | typeof PROC | typeof LIST | typeof REPEAT | typeof LOOP | typeof CATCH;

/**
 * One class for every kind, each using some of the fields, on purpose: the
 * hot loop in step() then sees a single object shape, which JS engines
 * optimise best. A discriminated union of classes would type-check more
 * tightly but make that loop polymorphic. `base` is the value-stack height
 * when the frame started; each instruction leaves exactly one slot above it.
 */
class Frame {
  pc = 0;
  // PROC
  proc: Procedure | null = null;
  /** The procedure's lines, after any default-input lines. */
  lines: readonly LogoList[] = [];
  line = -1;
  /** Tail-called where no output is allowed: an output is an error. */
  check = false;
  /** Tail-called as OUTPUT's input: stopping without a value is an error. */
  mustOutput = false;
  /** For those two errors: the procedure this frame replaced, and its line. */
  origin: Place | null = null;
  /** TEST's result in this procedure: IFTRUE and IFFALSE read it. */
  test: boolean | undefined = undefined;
  // LIST, LOOP, CATCH
  label = "";
  /** RUNRESULT: wrap the value in a list ([] for none). */
  wrap = false;
  /** Explicit-slot template inputs (?, ?1...), for APPLY and INVOKE. */
  slots: readonly Datum[] | null = null;
  // REPEAT
  count = 0;
  total = 0;
  // LOOP
  driver: Driver | null = null;
  expr = false;
  /** What # outputs in templates this loop applies; 0 if it applies none. */
  index = 0;
  /** What ?REST outputs: per data input, what follows the current member. */
  rests: readonly Datum[] | null = null;
  // CATCH
  tag = "";
  // Owners (PROC, FOR's LOOP, a named-slot template's LIST)
  /** Trail height where this owner's saved values begin. */
  trailBase = 0;
  /** Names saved on the trail since trailBase; null if not an owner. */
  saved: readonly string[] | null = null;
  /** Names this activation bound itself (inputs, LOCALs): LOCAL skips them. */
  own: readonly string[] = [];

  constructor(
    readonly kind: Kind,
    public code: readonly Instr[],
    readonly base: number,
  ) {}
}

const MAX_DEPTH = 100_000;
/** TYPE's longest unfinished line, in characters. */
const MAX_LINE = 4096;
const NO_ARGS: readonly Datum[] = [];
const NO_CODE: readonly Instr[] = [];

export class Interpreter implements Workspace {
  generation = 0;
  readonly turtle: Turtle;
  private readonly procs = new Map<string, Procedure>();
  readonly plists = new Plists();
  readonly buried = new Buried();
  /** Every variable's current value (shallow binding). */
  private readonly values = new Map<string, Value>();
  /** The trail: names, and the values their binding hid (parallel arrays). */
  private readonly trailNames: string[] = [];
  private readonly trailOld: (Value | typeof ABSENT)[] = [];
  private frames: Frame[] = [];
  private stack: Slot[] = [];
  private noOutputFrom = "";
  private pending: string[] = [];
  /** Lines given to load(), run one after another as if typed. */
  private queued: string[] = [];
  private def: { name: string; key: string; title: LogoList; lines: LogoList[]; macro: boolean } | null = null;
  /** TYPE's text, waiting for the rest of its line. */
  private lineBuffer = "";
  private topTest: boolean | undefined = undefined;
  private lastError: LogoList = LogoList.EMPTY;
  private errorAt: Place | null = null;
  /** The place the last macro to finish left from (see leave). */
  private macroPlace: Place | null = null;
  private gensyms = 0;
  /** Descriptions for HELP (help.ts); the console fetches them. */
  docs: DocsState = "unavailable";

  constructor(readonly host: Host) {
    this.turtle = new Turtle(host.events);
  }

  /** "?" normally, ">" inside TO...END, "~" while a line continues. */
  get prompt(): string {
    return this.pending.length > 0 ? "~" : this.def ? ">" : "?";
  }

  get running(): boolean {
    return this.frames.length > 0 || this.queued.length > 0;
  }

  arity(name: string): Arity | undefined {
    return PRIMS.get(name) ?? this.procs.get(name)?.arity;
  }

  procedure(name: string): Procedure | undefined {
    return this.procs.get(name.toLowerCase());
  }

  /** Every procedure defined, in the order first defined. */
  procedures(): Procedure[] {
    return [...this.procs.values()];
  }

  /** The variables that have values, lowercase. */
  variableNames(): string[] {
    const out: string[] = [];
    for (const [name, v] of this.values) if (v !== UNBOUND) out.push(name);
    return out;
  }

  /** ERN: forgets a variable's value (the visible binding of it). */
  eraseVariable(name: string): void {
    this.values.delete(name);
  }

  // Input ---------------------------------------------------------------------

  /** One line typed at the prompt. Runs nothing itself: call step(). */
  submitLine(text: string): void {
    if (this.running) return;
    this.accept(text);
  }

  /**
   * A whole program (an example), run line by line as if typed, each line
   * echoed first. Stops at the first error. Runs nothing itself: call step().
   */
  load(text: string): void {
    if (this.running) return;
    this.queued = text.split(/\r?\n/);
  }

  private accept(text: string): void {
    this.pending.push(text);
    const src = this.pending.join("\n");
    if (incomplete(src)) return;
    this.pending = [];
    try {
      if (this.def) {
        this.defineLine(src);
        return;
      }
      const line = read(src);
      const head = line.at(0);
      const word = typeof head === "string" ? head.toLowerCase() : "";
      if (word === "to" || word === ".macro") {
        this.beginDefinition(line, word === ".macro");
      } else if (line.length > 0) {
        this.frames.push(new Frame(TOP, compile(line, "stmt", this), 0));
      }
    } catch (e) {
      this.queued = [];
      this.report(fromEngine(e));
    }
  }

  /** The next line of a load(): echoed, then accepted like a typed line. */
  private acceptQueued(): void {
    const text = this.queued.shift()!;
    if (text.trim() === "" && this.pending.length === 0) return;
    this.print(`${this.prompt} ${text}`, "echo");
    this.accept(text);
  }

  private beginDefinition(line: LogoList, macro: boolean): void {
    const caller = macro ? ".macro" : "to";
    const name = line.at(1);
    if (name === undefined) throw new LogoError(`not enough inputs to ${caller}`, E.NOT_ENOUGH_INPUTS);
    const key = this.checkName(caller, name);
    parseParams(caller, line.rest().rest(), true); // reject bad inputs now, not at END
    this.def = { name: name as string, key, title: line, lines: [], macro };
  }

  /** A name for TO or DEFINE: one a plain call can reach, and not a primitive's. */
  private checkName(caller: string, name: Datum): string {
    if (typeof name !== "string" || /^-?[\d.]/.test(name) || !callable(name)) throw badInput(caller, name);
    const key = name.toLowerCase();
    // A procedure "end" would end every TO after it. TO itself is a
    // primitive in UCBLogo, though it isn't in PRIMS here.
    if (key === "end") throw badInput(caller, name);
    if (PRIMS.has(key) || key === "to") throw new LogoError(`${key} is a primitive`, E.IS_PRIMITIVE);
    return key;
  }

  private defineLine(src: string): void {
    const def = this.def!;
    const line = read(src);
    const head = line.at(0);
    if (line.length === 1 && typeof head === "string" && head.toLowerCase() === "end") {
      this.def = null;
      this.install(def.name, def.key, parseParams("to", def.title.rest().rest(), true), def.lines, def.macro);
      this.print(`${def.name} defined`, "info");
    } else if (line.length > 0) {
      def.lines.push(line);
    }
  }

  private install(name: string, key: string, p: Params, lines: readonly LogoList[], macro = false): void {
    this.procs.set(key, makeProcedure("to", name, p, lines, macro));
    this.generation++;
  }

  /** DEFINE (and .DEFMACRO): text is [[inputs...] [line] [line]...], as TEXT outputs. */
  define(name: Datum, text: LogoList, macro = false): void {
    const caller = macro ? ".defmacro" : "define";
    const key = this.checkName(caller, name);
    const inputs = text.at(0);
    if (inputs === undefined || !isList(inputs)) throw badInput(caller, text);
    const lines = text.rest().toArray();
    for (const l of lines) {
      if (!isList(l)) throw badInput(caller, text);
    }
    this.install(name as string, key, parseParams(caller, inputs, false), lines as LogoList[], macro);
  }

  /** TEXT: the inverse of DEFINE. */
  text(name: string): LogoList {
    const p = this.procs.get(name.toLowerCase());
    if (!p) {
      if (PRIMS.has(name.toLowerCase())) throw new LogoError(`${name.toLowerCase()} is a primitive`, E.IS_PRIMITIVE);
      throw new LogoError(`I don't know how to ${name}`, E.DONT_KNOW);
    }
    const inputs: Datum[] = [...p.required, ...p.optional.map((o) => o.dflt.cons(o.name))];
    if (p.rest !== null) inputs.push(listOf(p.rest));
    if (p.arity.dflt !== p.required.length) inputs.push(p.arity.dflt);
    return listOf(LogoList.adopt(inputs), ...p.lines);
  }

  /** A procedure's definition as lines to type: TO line, body, END (PO, share links). */
  definition(p: Procedure): string[] {
    return [this.title(p), ...p.lines.map(printForm), "end"];
  }

  /**
   * Share links: defines procedures from TO...END lines (splitProgram's
   * definitions) and runs nothing. If a TO line is refused (a bad name),
   * the lines after it are skipped, never run as commands; an unfinished
   * definition at the end is dropped.
   */
  loadDefinitions(lines: readonly string[]): void {
    if (this.running) return;
    for (const src of lines) {
      const head = lineHead(src)?.head;
      if (!this.def && head !== "to" && head !== ".macro") continue;
      this.accept(src);
    }
    if (this.def) this.halt();
  }

  /** The TO line that would define a procedure (for HELP). */
  title(p: Procedure): string {
    const out = [p.macro ? ".macro" : "to", p.name, ...p.required.map((n) => `:${n}`)];
    for (const o of p.optional) out.push(`[:${o.name} ${o.dflt.map(showForm).join(" ")}]`);
    if (p.rest !== null) out.push(`[:${p.rest}]`);
    if (p.arity.dflt !== p.required.length) out.push(String(p.arity.dflt));
    return out.join(" ");
  }

  /** Abandons the running program, an unfinished TO, and continued lines. */
  halt(): void {
    this.flushLine();
    this.cut(0);
    this.stack = [];
    this.pending = [];
    this.queued = [];
    this.def = null;
    this.turtle.cancelFilled();
  }

  // Running -------------------------------------------------------------------

  /**
   * Runs until the program finishes ("idle"), `deadline` (a performance.now()
   * time) passes ("running"), or the event queue is full ("paused").
   */
  step(deadline: number): StepResult {
    const { events, maxQueue } = this.host;
    let n = 0;
    for (;;) {
      try {
        // The queue is checked only where events can be added (calls,
        // echoed lines, ends of lines), not after every instruction.
        if (events.size >= maxQueue) return "paused";
        while (this.frames.length > 0 || this.queued.length > 0) {
          if ((++n & 1023) === 0 && performance.now() >= deadline) return "running";
          if (this.frames.length === 0) {
            this.acceptQueued();
            if (events.size >= maxQueue) return "paused";
            continue;
          }
          const f = this.frames[this.frames.length - 1]!;
          const ins = f.code[f.pc];
          if (ins === undefined) {
            this.finish(f);
            if (events.size >= maxQueue) return "paused";
            continue;
          }
          f.pc++;
          switch (ins.op) {
            case "const":
              this.stack.push(ins.v);
              break;
            case "var":
              this.stack.push(this.lookup(ins.name));
              break;
            case "call":
              this.call(ins);
              if (events.size >= maxQueue) return "paused";
              break;
            case "end": {
              // The contract every primitive keeps (primitives.ts): one
              // slot per instruction. A break here is an interpreter bug.
              if (this.stack.length !== f.base + 1) {
                throw new Error(`value stack: ${this.stack.length} slots at the end of an instruction, expected ${f.base + 1}`);
              }
              const v = this.stack.pop();
              if (v !== NOTHING && v !== undefined) {
                throw new LogoError(`You don't say what to do with ${showForm(v)}`, E.DONT_SAY);
              }
              break;
            }
          }
        }
        return "idle";
      } catch (thrown) {
        const e = fromEngine(thrown);
        if (!this.caught(e)) {
          this.report(e);
          this.turtle.cancelFilled();
          this.cut(0);
          this.stack = [];
          this.queued = [];
          return "idle";
        }
      }
    }
  }

  private top(): Frame {
    return this.frames[this.frames.length - 1]!;
  }

  // Frames and bindings -------------------------------------------------------

  /**
   * Removes frames[k] and everything above it, restoring the values their
   * owners hid. Every way frames leave goes through here, so no exit
   * (STOP, OUTPUT, THROW, an error, Stop) can leave a local behind. Owners
   * bind only while innermost, so the lowest removed owner's trailBase is
   * where all the removed bindings begin.
   */
  private cut(k: number): void {
    if (k === this.frames.length - 1) {
      // The common case, one frame finishing: pop() is cheaper in V8 than
      // shrinking the array through its length.
      const f = this.frames.pop()!;
      if (f.saved !== null) this.unbindTo(f.trailBase);
      return;
    }
    for (let i = k; i < this.frames.length; i++) {
      const f = this.frames[i]!;
      if (f.saved !== null) {
        this.unbindTo(f.trailBase);
        break;
      }
    }
    this.frames.length = k;
  }

  private unbindTo(height: number): void {
    const { values, trailNames, trailOld } = this;
    while (trailNames.length > height) {
      const name = trailNames.pop()!;
      const old = trailOld.pop()!;
      if (old === ABSENT) values.delete(name);
      else values.set(name, old);
    }
  }

  /**
   * For a tail call: removes frames[index] (the procedure being replaced)
   * and those above it *without* restoring their bindings, which the callee
   * inherits (it must still see them: scope is dynamic). Returns the names
   * saved in that stretch of the trail, the callee's `saved`. With other
   * owners among the removed frames (`output f :x` inside FOR or a
   * template), their entries are compacted to the first per name (the value
   * from before the replaced procedure), so loops through them stay bounded.
   */
  private takeOver(index: number): readonly string[] {
    const replaced = this.frames[index]!;
    let saved = replaced.saved!;
    let merged = false;
    for (let i = index + 1; i < this.frames.length; i++) {
      const more = this.frames[i]!.saved;
      if (more === null) continue;
      merged = true;
      for (const n of more) if (!saved.includes(n)) saved = [...saved, n];
    }
    if (merged) this.compactTrail(replaced.trailBase);
    this.frames.length = index;
    return saved;
  }

  private compactTrail(from: number): void {
    const { trailNames, trailOld } = this;
    const seen = new Set<string>();
    let w = from;
    for (let i = from; i < trailNames.length; i++) {
      const n = trailNames[i]!;
      if (seen.has(n)) continue;
      seen.add(n);
      trailNames[w] = n;
      trailOld[w] = trailOld[i]!;
      w++;
    }
    trailNames.length = w;
    trailOld.length = w;
  }

  /** Makes `f` an owner, its bindings starting at the current trail height. */
  private makeOwner(f: Frame, saved: readonly string[] = []): void {
    f.trailBase = this.trailNames.length;
    f.saved = saved;
  }

  /** Binds `name` in owner `f` (the innermost), saving what it hides once. */
  private bind(f: Frame, name: string, value: Value): void {
    if (!f.saved!.includes(name)) {
      this.save(name);
      f.saved = [...f.saved!, name];
    }
    this.values.set(name, value);
  }

  private save(name: string): void {
    this.trailNames.push(name);
    const old = this.values.get(name); // the table never holds undefined
    this.trailOld.push(old === undefined ? ABSENT : old);
  }

  /**
   * Makes new frame `f` an owner binding `names` to `vals`: nothing is saved
   * in its stretch yet, so each name is saved without checking (and `names`
   * itself, shared and never changed, becomes its saved list).
   */
  private bindFresh(f: Frame, names: readonly string[], vals: readonly Value[]): void {
    this.makeOwner(f, names);
    for (let i = 0; i < names.length; i++) {
      const n = names[i]!;
      this.save(n);
      this.values.set(n, vals[i]!);
    }
  }

  /** The innermost owner, which LOCAL binds in; null at top level. */
  private owner(): Frame | null {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.saved !== null) return f;
    }
    return null;
  }

  private call(ins: CallInstr): void {
    const { argc } = ins;
    const slots = argc === 0 ? NO_ARGS : this.stack.splice(this.stack.length - argc, argc);
    for (const a of slots) {
      if (a === NOTHING) {
        // .MAYBEOUTPUT's input may have no value; then it stops, as STOP.
        if (ins.prim === MAYBE_OUTPUT) {
          this.leave(this.procIndex(ins.name), NOTHING);
          return;
        }
        throw this.noValue(ins.name);
      }
    }
    const args = slots as readonly Datum[];
    const prim = ins.prim;
    if (prim) {
      if (prim.control) {
        prim.control(this, args, ins.name);
        return;
      }
      const r = prim.fn!(this, args, ins.name);
      if (r === undefined) this.nothing(ins.name);
      else this.stack.push(r as Datum);
      return;
    }
    const proc = this.procs.get(ins.name);
    if (!proc) throw new LogoError(`I don't know how to ${ins.name}`, E.DONT_KNOW);
    if (proc.macro) this.expand(proc, args);
    else this.enter(proc, args);
  }

  /** True when the frame's next instruction ends its procedure's last instruction. */
  private atTail(f: Frame): boolean {
    return (
      f.kind === PROC &&
      f.pc === f.code.length - 1 &&
      f.code[f.pc]!.op === "end" &&
      f.line === f.lines.length - 1
    );
  }

  /**
   * If the call about to be made is OUTPUT's input (output f :x), the index
   * of the procedure frame OUTPUT would leave, so the call can replace it;
   * else -1. Not through a CATCH, which must stay to catch the callee's THROW.
   */
  private outputTarget(): number {
    const caller = this.top();
    const next = caller.code[caller.pc];
    if (next?.op !== "call" || next.argc !== 1 || next.prim !== OUTPUT) return -1;
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const k = this.frames[i]!.kind;
      if (k === PROC) return i;
      if (k === CATCH || k === TOP) return -1;
    }
    return -1;
  }

  private placeOf(f: Frame): Place {
    return f.origin ?? { proc: f.proc!, line: f.lines[f.line] };
  }

  private enter(proc: Procedure, args: readonly Datum[]): void {
    // The call was parsed with the arity the procedure had then; a DEFINE
    // or TO since (a REPEAT body is parsed once) may have changed it.
    if (args.length < proc.arity.min) throw new LogoError(`not enough inputs to ${proc.name}`, E.NOT_ENOUGH_INPUTS);
    if (args.length > proc.arity.max) throw new LogoError(`too many inputs to ${proc.name}`, E.TOO_MUCH_IN_PARENS);
    const caller = this.top();
    let mustOutput = false;
    let target = this.outputTarget();
    if (target >= 0) {
      // output f :x: the callee's value is the caller's output, so the callee
      // takes over the caller's frame. It must output something.
      mustOutput = true;
    } else if (this.atTail(caller)) {
      // Tail call: the callee finishes the caller's work, so the caller's
      // frame goes. The caller's END would have rejected an output; the
      // callee's frame inherits that check.
      target = this.frames.length - 1;
    } else if (this.frames.length >= MAX_DEPTH) {
      throw new LogoError("Stack overflow", E.STACK_OVERFLOW);
    }

    // The inputs' values, in the order of proc.params.
    const nreq = proc.required.length;
    const nopt = proc.optional.length;
    const given = args.length - nreq; // optional inputs given (and rest)
    let vals: readonly Value[] = args; // the common case: required inputs only
    if (nopt > 0 || proc.rest !== null) {
      const v: Value[] = args.slice(0, nreq);
      for (let i = 0; i < nopt; i++) v.push(i < given ? args[nreq + i]! : UNBOUND);
      if (proc.rest !== null) v.push(LogoList.adopt(args.slice(nreq + nopt)));
      vals = v;
    }
    let lines = proc.lines;
    if (given < nopt) lines = [...proc.defaults.slice(Math.max(given, 0)), ...lines];

    const params = proc.params;
    let f: Frame;
    if (target >= 0) {
      const replaced = this.frames[target]!;
      const saved = this.takeOver(target);
      this.stack.length = replaced.base;
      const nf = new Frame(PROC, [], replaced.base);
      nf.trailBase = replaced.trailBase;
      nf.saved = saved;
      // Names the replaced frames already saved are just overwritten: the
      // value from before them is on the trail once (constant space).
      for (let i = 0; i < params.length; i++) this.bind(nf, params[i]!, vals[i]!);
      f = nf;
      // In statement position (not OUTPUT's input) the caller's END would
      // have rejected a value, so the callee must not output one.
      nf.check = mustOutput ? replaced.check : true;
      nf.mustOutput = mustOutput || replaced.mustOutput;
      nf.origin = this.placeOf(replaced);
    } else {
      f = new Frame(PROC, [], this.stack.length);
      this.bindFresh(f, params, vals);
    }
    f.own = params;
    f.proc = proc;
    f.lines = lines;
    this.frames.push(f); // its first line compiles in finish(), so errors name it
  }

  private finish(f: Frame): void {
    switch (f.kind) {
      case TOP:
        this.cut(this.frames.length - 1);
        this.stack.length = 0;
        if (this.frames.length === 0) this.flushLine();
        return;
      case PROC:
        if (f.line + 1 < f.lines.length) {
          f.line++;
          f.code = compile(f.lines[f.line]!, "stmt", this);
          f.pc = 0;
          return;
        }
        this.leave(this.frames.length - 1, NOTHING);
        return;
      case LIST:
      case CATCH: {
        let v = this.stack.length > f.base ? this.stack.pop()! : NOTHING;
        if (v === NOTHING && f.code.length === 0) this.noOutputFrom = f.label;
        if (f.wrap) v = v === NOTHING ? LogoList.EMPTY : listOf(v);
        this.cut(this.frames.length - 1);
        this.stack.length = f.base;
        this.stack.push(v);
        return;
      }
      case REPEAT:
        if (f.count < f.total) {
          f.count++;
          f.pc = 0;
          return;
        }
        this.cut(this.frames.length - 1);
        this.stack.length = f.base;
        this.nothing("repeat");
        return;
      case LOOP: {
        const v = f.expr && this.stack.length > f.base ? this.stack.pop()! : NOTHING;
        this.stack.length = f.base;
        this.advance(f, v === NOTHING ? undefined : v);
        return;
      }
    }
  }

  /** Returns from the procedure frame at `index` (and everything above it). */
  private leave(index: number, value: Slot): void {
    const f = this.frames[index]!;
    // Where a macro's output came from, for expand()'s error about it.
    if (f.proc!.macro) this.macroPlace = this.placeOf(f);
    this.cut(index);
    this.stack.length = f.base;
    if (value === NOTHING) {
      this.noOutputFrom = f.proc!.name;
      if (f.mustOutput) {
        this.errorAt = f.origin;
        throw new LogoError(`${f.proc!.name} didn't output to output`, E.DIDNT_OUTPUT);
      }
    } else if (f.check) {
      this.errorAt = f.origin;
      throw new LogoError(`You don't say what to do with ${showForm(value)}`, E.DONT_SAY);
    }
    this.stack.push(value);
  }

  private procIndex(label: string): number {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      if (this.frames[i]!.kind === PROC) return i;
    }
    throw new LogoError(`Can only use ${label} inside a procedure`, E.STOP_OUTSIDE_PROC);
  }

  private procFrame(): Frame | null {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.kind === PROC) return f;
    }
    return null;
  }

  private where(): Place | null {
    const at = this.errorAt;
    this.errorAt = null;
    if (at) return at;
    const f = this.procFrame();
    return f ? this.placeOf(f) : null;
  }

  /**
   * An error inside CATCH "ERROR: remembered for ERROR, and the program goes
   * on after the CATCH, which outputs nothing. False if nothing catches it.
   */
  private caught(e: unknown): boolean {
    if (!(e instanceof LogoError)) return false;
    let i = this.frames.length - 1;
    while (i >= 0 && !(this.frames[i]!.kind === CATCH && this.frames[i]!.tag === "error")) i--;
    if (i < 0) return false;
    const at = this.where();
    this.lastError = listOf(e.code, e.message, at ? at.proc.name : LogoList.EMPTY, at?.line ?? LogoList.EMPTY);
    this.unwindTo(i, NOTHING, "catch");
    return true;
  }

  private unwindTo(index: number, value: Slot, from: string): void {
    const f = this.frames[index]!;
    this.cut(index);
    this.stack.length = f.base;
    if (value === NOTHING) this.nothing(from);
    else this.stack.push(value);
  }

  private report(e: unknown): void {
    this.flushLine();
    let message: string;
    if (e instanceof LogoError) {
      message = e.message;
    } else {
      console.error(e);
      message = "Logo hit an internal error (details in the browser console)";
    }
    const at = this.where();
    this.print(at ? `${message} in ${at.proc.name}` : message, "error");
    if (at?.line) this.print(showForm(at.line), "error");
  }

  // For primitives ------------------------------------------------------------

  print(text: string, kind: PrintKind = "out"): void {
    if (this.lineBuffer !== "" && kind === "out") {
      text = this.lineBuffer + text;
      this.lineBuffer = "";
    }
    this.host.events.push({ t: "print", text, kind });
  }

  /**
   * TYPE: text without ending the line. Past MAX_LINE characters the line
   * is printed anyway, so `forever [type "a]` makes events (and pauses for
   * the screen like any output) instead of growing a string without end.
   */
  type(text: string): void {
    this.lineBuffer += text;
    if (this.lineBuffer.length >= MAX_LINE) this.print("");
  }

  private flushLine(): void {
    if (this.lineBuffer !== "") this.print("");
  }

  emit(e: DrawEvent): void {
    this.host.events.push(e);
  }

  /** Leaves "no value" as a command's result. */
  nothing(from: string): void {
    this.noOutputFrom = from;
    this.stack.push(NOTHING);
  }

  /** The error for a value that wasn't there: "f didn't output to while". */
  noValue(to: string): LogoError {
    return new LogoError(`${this.noOutputFrom} didn't output to ${to}`, E.DIDNT_OUTPUT);
  }

  lookup(name: string): Datum {
    const v = this.values.get(name);
    if (v === undefined || v === UNBOUND) throw new LogoError(`${name} has no value`, E.NO_VALUE);
    return v;
  }

  hasValue(name: string): boolean {
    const v = this.values.get(name);
    return v !== undefined && v !== UNBOUND;
  }

  /**
   * MAKE: the innermost variable of that name (shallow binding: the one in
   * the table), else a new global, which no trail entry will remove.
   */
  setVar(name: string, value: Datum): void {
    this.values.set(name, value);
  }

  /** LOCAL: a variable of the innermost owner's, with no value yet. */
  declareLocal(name: string): void {
    const f = this.owner();
    if (f === null) {
      // At top level LOCAL makes a global, as UCBLogo does.
      if (!this.values.has(name)) this.values.set(name, UNBOUND);
      return;
    }
    if (f.own.includes(name)) {
      // Already this activation's: LOCAL again starts it over with no
      // value, as UCBLogo's (a new binding over the old) does.
      this.values.set(name, UNBOUND);
      return;
    }
    f.own = [...f.own, name];
    this.bind(f, name, UNBOUND);
  }

  /** A variable of the running loop's own (FOR's counter). */
  setLoopVar(name: string, value: Datum): void {
    const f = this.top();
    if (!f.own.includes(name)) f.own = [...f.own, name];
    this.bind(f, name, value);
  }

  repeat(total: number, body: LogoList): void {
    if (total <= 0) {
      this.nothing("repeat");
      return;
    }
    const f = new Frame(REPEAT, compile(body, "stmt", this), this.stack.length);
    f.count = 1;
    f.total = total;
    this.frames.push(f);
  }

  repcount(): number {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.kind === REPEAT) return f.count;
    }
    return -1;
  }

  /** Runs a list for RUN/IF/IFELSE; its last value (if any) is the result. */
  runList(list: LogoList, label: string): void {
    const caller = this.top();
    if (this.atTail(caller)) {
      // In tail position the list simply becomes the rest of the procedure,
      // so a recursive call at its end is a tail call too. Compiled as
      // statements: the caller's END would have rejected a value anyway.
      caller.code = compile(list, "stmt", this);
      caller.pc = 0;
      return;
    }
    this.pushList(LIST, list, label);
  }

  /**
   * Pushes a LIST or CATCH frame. With `names`, it's an owner binding them
   * to `args` (a named-slot template's inputs).
   */
  private pushList(
    kind: typeof LIST | typeof CATCH,
    list: LogoList,
    label: string,
    tag = "",
    names?: readonly string[],
    args?: readonly Datum[],
  ): Frame {
    const f = new Frame(kind, [], this.stack.length);
    f.label = label;
    f.tag = tag;
    this.frames.push(f);
    if (names) {
      this.bindFresh(f, names, args!);
      f.own = names;
    }
    // Compiled once pushed, so CATCH "ERROR also catches errors in parsing it.
    f.code = compile(list, "expr", this);
    return f;
  }

  /** RUNRESULT: [value], or [] if the list outputs nothing. */
  /** RUNPARSE (parser.ts; here so primitives.ts needn't import the parser). */
  runparse(list: LogoList): LogoList {
    return runparse(list);
  }

  runResult(list: LogoList): void {
    this.pushList(LIST, list, "runresult").wrap = true;
  }

  /**
   * Starts a loop: the driver is called at once, with undefined. With
   * `ownScope` the loop is an owner, for a variable of its own (FOR's).
   */
  loop(label: string, driver: Driver, ownScope = false): void {
    const f = new Frame(LOOP, [], this.stack.length);
    f.label = label;
    f.driver = driver;
    this.frames.push(f);
    if (ownScope) this.makeOwner(f);
    this.advance(f, undefined);
  }

  /**
   * A macro call (.MACRO): runs the macro's body for its output, a list of
   * instructions, then runs that list in the macro's place, as RUN would, so
   * a STOP or OUTPUT in it acts on the caller, its value is the call's, and
   * a call at the end of the caller's last line is still a tail call.
   */
  private expand(proc: Procedure, args: readonly Datum[]): void {
    let entered = false;
    this.loop(proc.name, (v) => {
      if (!entered) {
        entered = true;
        return { enter: proc, args };
      }
      if (v === undefined || !isList(v)) {
        // Reported as UCBLogo does: in the macro, at its OUTPUT line.
        this.errorAt = this.macroPlace;
        throw new LogoError(`Macro returned ${v === undefined ? "nothing" : showForm(v)} instead of a list`, E.MACRO_RETURNED);
      }
      return { tail: v };
    });
  }

  private advance(f: Frame, value: Datum | undefined): void {
    const next = f.driver!(value);
    if (next !== null && "run" in next) {
      f.code = compile(next.run, next.expr ? "expr" : "stmt", this);
      f.expr = next.expr;
      f.pc = 0;
      return;
    }
    if (next !== null && "enter" in next) {
      // As for apply: the procedure's frame goes on top; its output comes back here.
      f.code = NO_CODE;
      f.expr = true;
      f.pc = 0;
      this.enter(next.enter, next.args);
      return;
    }
    if (next !== null && "apply" in next) {
      // No code of its own: the template's frame (or a primitive's value)
      // goes on top, and when it's done this frame finishes with its value.
      f.code = NO_CODE;
      f.expr = true;
      f.pc = 0;
      f.index = next.index;
      f.rests = next.rests ?? null;
      this.apply(next.apply, next.args, f.label);
      return;
    }
    this.cut(this.frames.length - 1);
    this.stack.length = f.base;
    if (next === null) this.nothing(f.label);
    else if ("result" in next) this.stack.push(next.result);
    else this.runList(next.tail, f.label);
  }

  /** #: the index of the innermost MAP, FOREACH, CASCADE... item. */
  iteration(): number {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.kind === LOOP && f.index > 0) return f.index;
    }
    throw new LogoError("Can only use # inside a template", E.STOP_OUTSIDE_PROC);
  }

  /** ?REST k: what follows the current member of data input k; undefined if k is out of range. */
  restData(k: number): Datum | undefined {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const r = this.frames[i]!.rests;
      if (r !== null) return k >= 1 ? r[k - 1] : undefined;
    }
    throw new LogoError("Can only use ?rest inside a template", E.STOP_OUTSIDE_PROC);
  }

  catchList(tag: string, list: LogoList): void {
    this.pushList(CATCH, list, "catch", tag.toLowerCase());
  }

  throwTag(tag: string, value: Datum | undefined): void {
    const key = tag.toLowerCase();
    if (key === "toplevel") {
      this.halt();
      return;
    }
    if (key === "error") {
      throw new LogoError(value === undefined ? 'Throw "Error' : printForm(value), E.THROW_ERROR);
    }
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.kind === CATCH && f.tag === key) {
        this.unwindTo(i, value ?? NOTHING, "catch");
        return;
      }
    }
    throw new LogoError(`Can't find catch tag for ${tag}`, E.NO_CATCH);
  }

  /** ERROR: the last error CATCH "ERROR caught, once; else []. */
  takeError(): LogoList {
    const e = this.lastError;
    this.lastError = LogoList.EMPTY;
    return e;
  }

  /**
   * APPLY and INVOKE. The template is a procedure name, a named-slot
   * template [[x y] expression], a procedure text [[x y] [line] [line]],
   * or an explicit-slot template [? * 2] whose ?, ?1, ?2... are the inputs.
   */
  apply(template: Datum, args: readonly Datum[], label: string): void {
    if (isWord(template)) {
      const name = String(template).toLowerCase();
      const arity = this.arity(name);
      if (!arity) throw new LogoError(`I don't know how to ${template}`, E.DONT_KNOW);
      if (args.length < arity.min) throw new LogoError(`not enough inputs to ${name}`, E.NOT_ENOUGH_INPUTS);
      if (args.length > arity.max) throw new LogoError(`too many inputs to ${name}`, E.TOO_MUCH_IN_PARENS);
      this.stack.push(...args);
      this.call({ op: "call", name, argc: args.length, prim: PRIMS.get(name) });
      return;
    }
    if (!isList(template)) throw badInput(label, template, E.APPLY_BAD);
    const head = template.at(0);
    if (head !== undefined && isList(head)) {
      const body = template.rest();
      if (body.length > 0 && body.every(isList)) {
        const proc = makeProcedure(label, "template", parseParams(label, head, false), body.toArray() as LogoList[]);
        this.enter(proc, args);
        return;
      }
      const names = slotNames(label, head);
      if (args.length < names.length) throw new LogoError(`not enough inputs to ${label}`, E.NOT_ENOUGH_INPUTS);
      if (args.length > names.length) throw new LogoError(`too many inputs to ${label}`, E.TOO_MUCH_IN_PARENS);
      this.pushList(LIST, body, label, "", names, args);
      return;
    }
    this.pushList(LIST, template, label).slots = args;
  }

  /** ? and ?n: input n (from 1) of the innermost explicit-slot template. */
  slot(n: number): Datum {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const s = this.frames[i]!.slots;
      if (s) {
        const v = s[n - 1];
        if (v === undefined) throw badInput("?", n);
        return v;
      }
    }
    throw new LogoError("? can only be used in a template", E.BAD_INPUT);
  }

  stopProcedure(): void {
    this.leave(this.procIndex("stop"), NOTHING);
  }

  output(value: Datum, label = "output"): void {
    this.leave(this.procIndex(label), value);
  }

  setTest(v: boolean): void {
    const f = this.procFrame();
    if (f) f.test = v;
    else this.topTest = v;
  }

  getTest(label: string): boolean {
    const f = this.procFrame();
    const v = f ? f.test : this.topTest;
    if (v === undefined) throw new LogoError(`${label} without TEST`, E.IFTRUE_WITHOUT_TEST);
    return v;
  }

  erase(name: string): void {
    const key = name.toLowerCase();
    if (PRIMS.has(key)) throw new LogoError(`${key} is a primitive`, E.IS_PRIMITIVE);
    if (!this.procs.delete(key)) throw new LogoError(`I don't know how to ${name}`, E.DONT_KNOW);
    this.buried.procs.delete(key);
    this.generation++;
  }

  gensym(): string {
    return `g${++this.gensyms}`;
  }
}

const OUTPUT = PRIMS.get("output");
const MAYBE_OUTPUT = PRIMS.get(".maybeoutput");

/**
 * The JS engine's own limits, reached by a Logo program (a word doubled
 * until it's too long, a list nested too deep to print), as Logo errors
 * that CATCH "ERROR can catch. Engines word these differently and Firefox
 * uses InternalError, so only the kind of error is relied on. Anything
 * else is left alone: it's an interpreter bug.
 */
function fromEngine(e: unknown): unknown {
  if (!(e instanceof Error) || !(e instanceof RangeError || e.name === "InternalError")) return e;
  return /stack|recursion/i.test(e.message)
    ? new LogoError("Stack overflow", E.STACK_OVERFLOW)
    : new LogoError("out of space", E.OUT_OF_SPACE);
}

interface Params {
  required: string[];
  optional: Optional[];
  rest: string | null;
  dflt: number | undefined;
}

function paramName(caller: string, d: Datum | undefined, colon = false): string {
  if (typeof d === "string") {
    const name = colon ? (d.startsWith(":") ? d.slice(1) : "") : d.replace(/^:/, "");
    if (name !== "") return name.toLowerCase();
  }
  throw badInput(caller, d ?? LogoList.EMPTY);
}

const slotNamesCache = new WeakMap<LogoList, readonly string[]>();

/** A named-slot template's input names, read once per list. */
function slotNames(caller: string, head: LogoList): readonly string[] {
  let names = slotNamesCache.get(head);
  if (names === undefined) {
    names = head.map((n) => paramName(caller, n));
    slotNamesCache.set(head, names);
  }
  return names;
}

/**
 * The inputs on a TO line (colons required) or in a DEFINE text: names
 * (required), [name default...] (optional), [name] (rest), then a number,
 * the default count, in that order.
 */
function parseParams(caller: string, items: LogoList, colons: boolean): Params {
  const p: Params = { required: [], optional: [], rest: null, dflt: undefined };
  for (const item of items) {
    if (p.dflt !== undefined) throw badInput(caller, item);
    if (isList(item)) {
      if (p.rest !== null) throw badInput(caller, item);
      const name = paramName(caller, item.at(0), colons);
      if (item.length === 1) p.rest = name;
      else p.optional.push({ name, dflt: item.rest() });
    } else if (typeof item === "number" || /^\d+$/.test(String(item))) {
      p.dflt = Number(item);
    } else {
      if (p.optional.length > 0 || p.rest !== null) {
        throw badInput(caller, item);
      }
      p.required.push(paramName(caller, item, colons));
    }
  }
  return p;
}

function makeProcedure(caller: string, name: string, p: Params, lines: readonly LogoList[], macro = false): Procedure {
  const nreq = p.required.length;
  const max = p.rest !== null ? Infinity : nreq + p.optional.length;
  const dflt = p.dflt ?? nreq;
  if (dflt < nreq || dflt > max) throw badInput(caller, dflt);
  return {
    name,
    required: p.required,
    optional: p.optional,
    rest: p.rest,
    params: [...p.required, ...p.optional.map((o) => o.name), ...(p.rest !== null ? [p.rest] : [])],
    lines,
    arity: { min: nreq, dflt, max },
    defaults: p.optional.map((o) => LogoList.of(["make", `"${o.name}`, ...o.dflt])),
    macro,
  };
}
