/**
 * The Logo interpreter: an explicit-stack machine over the instruction
 * arrays from parser.ts.
 *
 * Every running procedure, REPEAT, or list given to RUN/IF is a Frame on a
 * heap-allocated stack, and values live on a separate value stack. Because
 * nothing is on the JavaScript call stack between instructions:
 *  - `step()` can stop after any instruction and resume later, so a program
 *    runs in time slices (the page stays responsive) and Stop always works;
 *  - recursion depth is limited by memory (MAX_DEPTH), not the JS stack;
 *  - a call in tail position replaces its caller's frame (UCBLogo's tail
 *    call guarantee), including through IF/IFELSE/RUN in tail position, so
 *    recursive loops run in constant space.
 *
 * Variables are dynamically scoped, as in UCBLogo: a procedure sees its
 * callers' variables.
 *
 * Output goes to `host.events` (events.ts). `step()` also pauses while that
 * queue holds `host.maxQueue` events, which keeps an endless drawing loop
 * in step with the screen.
 */
import type { DrawEvent, EventQueue, PrintKind } from "./events.ts";
import { showForm } from "./format.ts";
import { compile, type Arity, type CallInstr, type Instr, type Workspace } from "./parser.ts";
import { PRIMS } from "./primitives.ts";
import { incomplete, read } from "./reader.ts";
import { Turtle } from "./turtle.ts";
import { LogoError, type Datum, type LogoList } from "./types.ts";

export interface Host {
  readonly events: EventQueue;
  /** step() pauses while this many events are waiting to be shown. */
  readonly maxQueue: number;
  bye(): void;
}

export type StepResult = "idle" | "running" | "paused";

export interface Procedure {
  readonly name: string;
  readonly params: readonly string[];
  readonly lines: readonly LogoList[];
  readonly source: readonly string[];
  readonly arity: Arity;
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
const LIST = 2; // a list run for its value (RUN, IF, IFELSE)
const REPEAT = 3; // REPEAT and FOREVER
type Kind = typeof TOP | typeof PROC | typeof LIST | typeof REPEAT;

class Frame {
  pc = 0;
  // PROC
  proc: Procedure | null = null;
  line = -1;
  /** Tail-called where no output is allowed: an output is an error. */
  check = false;
  // LIST
  label = "";
  // REPEAT
  count = 0;
  total = 0;

  constructor(
    readonly kind: Kind,
    public code: readonly Instr[],
    readonly scope: Scope,
    readonly base: number,
  ) {}
}

const MAX_DEPTH = 100_000;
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
  private def: { name: string; key: string; params: string[]; lines: LogoList[]; source: string[] } | null = null;

  constructor(readonly host: Host) {
    this.turtle = new Turtle(host.events);
  }

  /** "?" normally, ">" inside TO...END, "~" while a line continues. */
  get prompt(): string {
    return this.pending.length > 0 ? "~" : this.def ? ">" : "?";
  }

  get running(): boolean {
    return this.frames.length > 0;
  }

  arity(name: string): Arity | undefined {
    return PRIMS.get(name) ?? this.procs.get(name)?.arity;
  }

  // Input ---------------------------------------------------------------------

  /** One line typed at the prompt. Runs nothing itself: call step(). */
  submitLine(text: string): void {
    if (this.running) return;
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
        this.beginDefinition(line, src);
      } else if (line.length > 0) {
        this.frames.push(new Frame(TOP, compile(line, "stmt", this), this.globals, 0));
      }
    } catch (e) {
      this.report(e);
    }
  }

  private beginDefinition(line: LogoList, src: string): void {
    const name = line[1];
    if (name === undefined) throw new LogoError("not enough inputs to to");
    if (typeof name !== "string" || /^-?[\d.]/.test(name)) {
      throw new LogoError(`to doesn't like ${showForm(name)} as input`);
    }
    const key = name.toLowerCase();
    if (PRIMS.has(key)) throw new LogoError(`${key} is a primitive`);
    const params: string[] = [];
    for (const p of line.slice(2)) {
      if (typeof p !== "string" || !p.startsWith(":") || p.length < 2) {
        throw new LogoError(`to doesn't like ${showForm(p)} as input`);
      }
      params.push(p.slice(1).toLowerCase());
    }
    this.def = { name, key, params, lines: [], source: [src] };
  }

  private defineLine(src: string): void {
    const def = this.def!;
    const line = read(src);
    def.source.push(src);
    const head = line[0];
    if (line.length === 1 && typeof head === "string" && head.toLowerCase() === "end") {
      const n = def.params.length;
      this.procs.set(def.key, {
        name: def.name,
        params: def.params,
        lines: def.lines,
        source: def.source,
        arity: { min: n, dflt: n, max: n },
      });
      this.generation++;
      this.def = null;
      this.print(`${def.name} defined`, "info");
    } else if (line.length > 0) {
      def.lines.push(line);
    }
  }

  /** Abandons the running program, an unfinished TO, and continued lines. */
  halt(): void {
    this.frames = [];
    this.stack = [];
    this.pending = [];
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
    try {
      while (this.frames.length > 0) {
        if (events.size >= maxQueue) return "paused";
        if ((++n & 1023) === 0 && performance.now() >= deadline) return "running";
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
            const v = this.stack.pop();
            if (v !== NOTHING && v !== undefined) {
              throw new LogoError(`You don't say what to do with ${showForm(v)}`);
            }
            break;
          }
        }
      }
    } catch (e) {
      this.report(e);
      this.frames = [];
      this.stack = [];
    }
    return "idle";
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
      if (a === NOTHING) throw new LogoError(`${this.noOutputFrom} didn't output to ${ins.name}`);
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
    if (!proc) throw new LogoError(`I don't know how to ${ins.name}`);
    this.enter(proc, args);
  }

  /** True when the frame's next instruction ends its procedure's last instruction. */
  private atTail(f: Frame): boolean {
    return (
      f.kind === PROC &&
      f.pc === f.code.length - 1 &&
      f.code[f.pc]!.op === "end" &&
      f.line === f.proc!.lines.length - 1
    );
  }

  private enter(proc: Procedure, args: readonly Datum[]): void {
    const caller = this.top();
    let parent = caller.scope;
    let base = this.stack.length;
    let check = false;
    if (this.atTail(caller)) {
      // Tail call: the callee finishes the caller's work, so the caller's
      // frame goes. The caller's END would have rejected an output; the
      // callee's frame inherits that check.
      this.frames.pop();
      base = caller.base;
      check = true;
      // Drop the caller's variables from the chain when the callee's own
      // inputs hide all of them (e.g. self-recursion), so loops written as
      // recursion run in constant memory.
      if (hides(proc.params, caller.scope)) parent = caller.scope.parent ?? this.globals;
    } else if (this.frames.length >= MAX_DEPTH) {
      throw new LogoError("Stack overflow");
    }
    const scope = new Scope(parent);
    proc.params.forEach((p, i) => scope.vars.set(p, args[i]!));
    const f = new Frame(PROC, [], scope, base);
    f.proc = proc;
    f.check = check;
    this.frames.push(f); // its first line compiles in finish(), so errors name it
  }

  private finish(f: Frame): void {
    switch (f.kind) {
      case TOP:
        this.frames.pop();
        this.stack.length = 0;
        return;
      case PROC: {
        const lines = f.proc!.lines;
        if (f.line + 1 < lines.length) {
          f.line++;
          f.code = compile(lines[f.line]!, "stmt", this);
          f.pc = 0;
          return;
        }
        this.leave(this.frames.length - 1, NOTHING);
        return;
      }
      case LIST: {
        const v = this.stack.length > f.base ? this.stack.pop()! : NOTHING;
        if (v === NOTHING && f.code.length === 0) this.noOutputFrom = f.label;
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
    }
  }

  /** Returns from the procedure frame at `index` (and everything above it). */
  private leave(index: number, value: Slot): void {
    const f = this.frames[index]!;
    this.frames.length = index;
    this.stack.length = f.base;
    if (value === NOTHING) this.noOutputFrom = f.proc!.name;
    else if (f.check) throw new LogoError(`You don't say what to do with ${showForm(value)}`);
    this.stack.push(value);
  }

  private procIndex(label: string): number {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      if (this.frames[i]!.kind === PROC) return i;
    }
    throw new LogoError(`Can only use ${label} inside a procedure`);
  }

  private currentProc(): Procedure | null {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const p = this.frames[i]!.proc;
      if (p) return p;
    }
    return null;
  }

  private report(e: unknown): void {
    let message: string;
    if (e instanceof LogoError) {
      message = e.message;
    } else {
      console.error(e);
      message = "Logo hit an internal error (details in the browser console)";
    }
    const proc = this.currentProc();
    this.print(proc ? `${message} in ${proc.name}` : message, "error");
  }

  // For primitives ------------------------------------------------------------

  print(text: string, kind: PrintKind = "out"): void {
    this.host.events.push({ t: "print", text, kind });
  }

  emit(e: DrawEvent): void {
    this.host.events.push(e);
  }

  /** Leaves "no value" as a command's result. */
  nothing(from: string): void {
    this.noOutputFrom = from;
    this.stack.push(NOTHING);
  }

  lookup(name: string): Datum {
    for (let s: Scope | null = this.scope(); s; s = s.parent) {
      const v = s.vars.get(name);
      if (v === UNBOUND) break;
      if (v !== undefined) return v;
    }
    throw new LogoError(`${name} has no value`);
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
    const f = new Frame(LIST, compile(list, "expr", this), caller.scope, this.stack.length);
    f.label = label;
    this.frames.push(f);
  }

  stopProcedure(): void {
    this.leave(this.procIndex("stop"), NOTHING);
  }

  output(value: Datum): void {
    this.leave(this.procIndex("output"), value);
  }

  erase(name: string): void {
    const key = name.toLowerCase();
    if (PRIMS.has(key)) throw new LogoError(`${key} is a primitive`);
    if (!this.procs.delete(key)) throw new LogoError(`I don't know how to ${name}`);
    this.generation++;
  }
}

function hides(params: readonly string[], scope: Scope): boolean {
  for (const name of scope.vars.keys()) if (!params.includes(name)) return false;
  return true;
}
