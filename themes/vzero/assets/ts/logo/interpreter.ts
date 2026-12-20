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
 * callers' variables.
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
import { callable, compile, type Arity, type CallInstr, type Instr, type Workspace } from "./parser.ts";
import { PRIMS } from "./primitives.ts";
import { incomplete, read, restOf } from "./reader.ts";
import { Turtle } from "./turtle.ts";
import { E, isList, isWord, LogoError, type Datum, type LogoList } from "./types.ts";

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
}

/**
 * What a loop's driver asks for next:
 *  run   run this list (for its value if `expr`), then call the driver again
 *        with that value;
 *  tail  end the loop by running this list as RUN would (its value, if any,
 *        is the loop's);
 *  null  end the loop, with no value.
 */
export type LoopStep = { readonly run: LogoList; readonly expr: boolean } | { readonly tail: LogoList } | null;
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

class Scope {
  readonly vars = new Map<string, Datum | typeof UNBOUND>();
  constructor(readonly parent: Scope | null) {}
}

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
  // CATCH
  tag = "";

  constructor(
    readonly kind: Kind,
    public code: readonly Instr[],
    readonly scope: Scope,
    readonly base: number,
  ) {}
}

const MAX_DEPTH = 100_000;
/** TYPE's longest unfinished line, in characters. */
const MAX_LINE = 4096;
const NO_ARGS: readonly Datum[] = [];

export class Interpreter implements Workspace {
  generation = 0;
  readonly turtle: Turtle;
  private readonly procs = new Map<string, Procedure>();
  private readonly globals = new Scope(null);
  private frames: Frame[] = [];
  private stack: Slot[] = [];
  private noOutputFrom = "";
  private pending: string[] = [];
  /** Lines given to load(), run one after another as if typed. */
  private queued: string[] = [];
  private def: { name: string; key: string; title: LogoList; lines: LogoList[] } | null = null;
  /** TYPE's text, waiting for the rest of its line. */
  private lineBuffer = "";
  private topTest: boolean | undefined = undefined;
  private lastError: LogoList = [];
  private errorAt: Place | null = null;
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
      const head = line[0];
      if (typeof head === "string" && head.toLowerCase() === "to") {
        this.beginDefinition(line);
      } else if (line.length > 0) {
        this.frames.push(new Frame(TOP, compile(line, "stmt", this), this.globals, 0));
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

  private beginDefinition(line: LogoList): void {
    const name = line[1];
    if (name === undefined) throw new LogoError("not enough inputs to to", E.NOT_ENOUGH_INPUTS);
    const key = this.checkName("to", name);
    parseParams("to", line.slice(2), true); // reject bad inputs now, not at END
    this.def = { name: name as string, key, title: line, lines: [] };
  }

  /** A name for TO or DEFINE: one a plain call can reach, and not a primitive's. */
  private checkName(caller: string, name: Datum): string {
    if (typeof name !== "string" || /^-?[\d.]/.test(name) || !callable(name)) throw badInput(caller, name);
    const key = name.toLowerCase();
    // "to" can't be called; a procedure "end" would end every TO after it.
    if (key === "to" || key === "end") throw badInput(caller, name);
    if (PRIMS.has(key)) throw new LogoError(`${key} is a primitive`, E.IS_PRIMITIVE);
    return key;
  }

  private defineLine(src: string): void {
    const def = this.def!;
    const line = read(src);
    const head = line[0];
    if (line.length === 1 && typeof head === "string" && head.toLowerCase() === "end") {
      this.def = null;
      this.install(def.name, def.key, parseParams("to", def.title.slice(2), true), def.lines);
      this.print(`${def.name} defined`, "info");
    } else if (line.length > 0) {
      def.lines.push(line);
    }
  }

  private install(name: string, key: string, p: Params, lines: readonly LogoList[]): void {
    this.procs.set(key, makeProcedure("to", name, p, lines));
    this.generation++;
  }

  /** DEFINE: text is [[inputs...] [line] [line]...], as TEXT outputs. */
  define(name: Datum, text: LogoList): void {
    const key = this.checkName("define", name);
    const inputs = text[0];
    if (inputs === undefined || !isList(inputs)) throw badInput("define", text);
    const lines = text.slice(1);
    for (const l of lines) {
      if (!isList(l)) throw badInput("define", text);
    }
    this.install(name as string, key, parseParams("define", inputs, false), lines as LogoList[]);
  }

  /** TEXT: the inverse of DEFINE. */
  text(name: string): LogoList {
    const p = this.procs.get(name.toLowerCase());
    if (!p) throw badInput("text", name);
    const inputs: Datum[] = [...p.required, ...p.optional.map((o) => [o.name, ...o.dflt])];
    if (p.rest !== null) inputs.push([p.rest]);
    if (p.arity.dflt !== p.required.length) inputs.push(p.arity.dflt);
    return [inputs, ...p.lines];
  }

  /** The TO line that would define a procedure (for HELP). */
  title(p: Procedure): string {
    const out = ["to", p.name, ...p.required.map((n) => `:${n}`)];
    for (const o of p.optional) out.push(`[:${o.name} ${o.dflt.map(showForm).join(" ")}]`);
    if (p.rest !== null) out.push(`[:${p.rest}]`);
    if (p.arity.dflt !== p.required.length) out.push(String(p.arity.dflt));
    return out.join(" ");
  }

  /** Abandons the running program, an unfinished TO, and continued lines. */
  halt(): void {
    this.flushLine();
    this.frames = [];
    this.stack = [];
    this.pending = [];
    this.queued = [];
    this.def = null;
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
        while (this.frames.length > 0 || this.queued.length > 0) {
          if (events.size >= maxQueue) return "paused";
          if ((++n & 1023) === 0 && performance.now() >= deadline) return "running";
          if (this.frames.length === 0) {
            this.acceptQueued();
            continue;
          }
          const f = this.frames[this.frames.length - 1]!;
          const ins = f.code[f.pc];
          if (ins === undefined) {
            this.finish(f);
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
          this.frames = [];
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

  private scope(): Scope {
    return this.frames.length > 0 ? this.top().scope : this.globals;
  }

  private call(ins: CallInstr): void {
    const { argc } = ins;
    const slots = argc === 0 ? NO_ARGS : this.stack.splice(this.stack.length - argc, argc);
    for (const a of slots) {
      if (a === NOTHING) throw this.noValue(ins.name);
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
    this.enter(proc, args);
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
    let parent = caller.scope;
    let base = this.stack.length;
    let replaced: Frame | null = null;
    let mustOutput = false;
    const target = this.outputTarget();
    if (target >= 0) {
      // output f :x: the callee's value is the caller's output, so the callee
      // takes over the caller's frame. It must output something.
      replaced = this.frames[target]!;
      this.frames.length = target;
      mustOutput = true;
    } else if (this.atTail(caller)) {
      // Tail call: the callee finishes the caller's work, so the caller's
      // frame goes. The caller's END would have rejected an output; the
      // callee's frame inherits that check.
      this.frames.pop();
      replaced = caller;
    } else if (this.frames.length >= MAX_DEPTH) {
      throw new LogoError("Stack overflow", E.STACK_OVERFLOW);
    }
    if (replaced) {
      base = replaced.base;
      this.stack.length = base;
      // Drop the caller's variables from the chain when the callee's own
      // inputs hide all of them (e.g. self-recursion), so loops written as
      // recursion run in constant memory.
      if (hides(proc.params, parent)) parent = parent.parent ?? this.globals;
    }
    const scope = new Scope(parent);
    const vars = scope.vars;
    const nreq = proc.required.length;
    proc.required.forEach((p, i) => vars.set(p, args[i]!));
    let lines = proc.lines;
    if (proc.optional.length > 0) {
      const given = args.length - nreq;
      proc.optional.forEach((o, i) => vars.set(o.name, i < given ? args[nreq + i]! : UNBOUND));
      if (given < proc.optional.length) lines = [...proc.defaults.slice(Math.max(given, 0)), ...lines];
    }
    if (proc.rest !== null) vars.set(proc.rest, args.slice(nreq + proc.optional.length));
    const f = new Frame(PROC, [], scope, base);
    f.proc = proc;
    f.lines = lines;
    if (replaced) {
      // In statement position (not OUTPUT's input) the caller's END would
      // have rejected a value, so the callee must not output one.
      f.check = mustOutput ? replaced.check : true;
      f.mustOutput = mustOutput || replaced.mustOutput;
      f.origin = this.placeOf(replaced);
    }
    this.frames.push(f); // its first line compiles in finish(), so errors name it
  }

  private finish(f: Frame): void {
    switch (f.kind) {
      case TOP:
        this.frames.pop();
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
        if (f.wrap) v = v === NOTHING ? [] : [v];
        this.frames.pop();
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
        this.frames.pop();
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
    this.frames.length = index;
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
    this.lastError = [e.code, e.message, at ? at.proc.name : [], at?.line ?? []];
    this.unwindTo(i, NOTHING, "catch");
    return true;
  }

  private unwindTo(index: number, value: Slot, from: string): void {
    const f = this.frames[index]!;
    this.frames.length = index;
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
    for (let s: Scope | null = this.scope(); s; s = s.parent) {
      const v = s.vars.get(name);
      if (v === UNBOUND) break;
      if (v !== undefined) return v;
    }
    throw new LogoError(`${name} has no value`, E.NO_VALUE);
  }

  hasValue(name: string): boolean {
    for (let s: Scope | null = this.scope(); s; s = s.parent) {
      const v = s.vars.get(name);
      if (v !== undefined) return v !== UNBOUND;
    }
    return false;
  }

  /** MAKE: the innermost existing variable of that name, else a global. */
  setVar(name: string, value: Datum): void {
    for (let s: Scope | null = this.scope(); s; s = s.parent) {
      if (s.vars.has(name)) {
        s.vars.set(name, value);
        return;
      }
    }
    this.globals.vars.set(name, value);
  }

  declareLocal(name: string): void {
    const s = this.scope();
    if (!s.vars.has(name)) s.vars.set(name, UNBOUND);
  }

  /** A variable of the running loop's own (FOR's counter). */
  setLoopVar(name: string, value: Datum): void {
    this.top().scope.vars.set(name, value);
  }

  repeat(total: number, body: LogoList): void {
    if (total <= 0) {
      this.nothing("repeat");
      return;
    }
    const f = new Frame(REPEAT, compile(body, "stmt", this), this.scope(), this.stack.length);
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
    this.pushList(LIST, list, label, caller.scope);
  }

  private pushList(kind: typeof LIST | typeof CATCH, list: LogoList, label: string, scope: Scope, tag = ""): Frame {
    const f = new Frame(kind, [], scope, this.stack.length);
    f.label = label;
    f.tag = tag;
    this.frames.push(f);
    // Compiled once pushed, so CATCH "ERROR also catches errors in parsing it.
    f.code = compile(list, "expr", this);
    return f;
  }

  /** RUNRESULT: [value], or [] if the list outputs nothing. */
  runResult(list: LogoList): void {
    this.pushList(LIST, list, "runresult", this.scope()).wrap = true;
  }

  /** Starts a loop: the driver is called at once, with undefined. */
  loop(label: string, driver: Driver, ownScope = false): void {
    const s = this.scope();
    const f = new Frame(LOOP, [], ownScope ? new Scope(s) : s, this.stack.length);
    f.label = label;
    f.driver = driver;
    this.frames.push(f);
    this.advance(f, undefined);
  }

  private advance(f: Frame, value: Datum | undefined): void {
    const next = f.driver!(value);
    if (next !== null && "run" in next) {
      f.code = compile(next.run, next.expr ? "expr" : "stmt", this);
      f.expr = next.expr;
      f.pc = 0;
      return;
    }
    this.frames.pop();
    this.stack.length = f.base;
    if (next === null) this.nothing(f.label);
    else this.runList(next.tail, f.label);
  }

  catchList(tag: string, list: LogoList): void {
    this.pushList(CATCH, list, "catch", this.scope(), tag.toLowerCase());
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
    this.lastError = [];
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
    const head = template[0];
    if (head !== undefined && isList(head)) {
      const body = restOf(template);
      if (body.length > 0 && body.every(isList)) {
        const proc = makeProcedure(label, "template", parseParams(label, head, false), body as LogoList[]);
        this.enter(proc, args);
        return;
      }
      const names = head.map((n) => paramName(label, n));
      if (args.length < names.length) throw new LogoError(`not enough inputs to ${label}`, E.NOT_ENOUGH_INPUTS);
      if (args.length > names.length) throw new LogoError(`too many inputs to ${label}`, E.TOO_MUCH_IN_PARENS);
      const scope = new Scope(this.scope());
      names.forEach((n, i) => scope.vars.set(n, args[i]!));
      this.pushList(LIST, body, label, scope);
      return;
    }
    this.pushList(LIST, template, label, this.scope()).slots = args;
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

  output(value: Datum): void {
    this.leave(this.procIndex("output"), value);
  }

  setTest(v: boolean): void {
    const f = this.procFrame();
    if (f) f.test = v;
    else this.topTest = v;
  }

  getTest(label: string): boolean {
    const f = this.procFrame();
    const v = f ? f.test : this.topTest;
    if (v === undefined) throw new LogoError(`${label} without test`, E.IFTRUE_WITHOUT_TEST);
    return v;
  }

  erase(name: string): void {
    const key = name.toLowerCase();
    if (PRIMS.has(key)) throw new LogoError(`${key} is a primitive`, E.IS_PRIMITIVE);
    if (!this.procs.delete(key)) throw new LogoError(`I don't know how to ${name}`, E.DONT_KNOW);
    this.generation++;
  }

  gensym(): string {
    return `g${++this.gensyms}`;
  }
}

const OUTPUT = PRIMS.get("output");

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

function hides(params: readonly string[], scope: Scope): boolean {
  for (const name of scope.vars.keys()) if (!params.includes(name)) return false;
  return true;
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
  throw badInput(caller, d ?? []);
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
      const name = paramName(caller, item[0], colons);
      if (item.length === 1) p.rest = name;
      else p.optional.push({ name, dflt: item.slice(1) });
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

function makeProcedure(caller: string, name: string, p: Params, lines: readonly LogoList[]): Procedure {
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
    defaults: p.optional.map((o) => ["make", `"${o.name}`, ...o.dflt]),
  };
}
