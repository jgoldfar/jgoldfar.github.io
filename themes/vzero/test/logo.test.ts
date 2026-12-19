/**
 * Logo interpreter tests (`make test`). Plain Node, no framework: each case
 * runs a program line by line, as typed at the prompt, and compares the
 * transcript. In expected transcripts, "! " marks an error and "~ " an
 * informational line (e.g. "square defined").
 *
 * Expected results follow UCBLogo 6.x (themes/vzero/ROADMAP.md); a case that
 * knowingly differs says so.
 */
import { EventQueue, type DrawEvent } from "../assets/ts/logo/events.ts";
import { Interpreter, type StepResult } from "../assets/ts/logo/interpreter.ts";
import { incomplete, read } from "../assets/ts/logo/reader.ts";

let passed = 0;
let failed = 0;

function check(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
  } else {
    failed++;
    console.log(`FAIL ${name}\n  expected ${e}\n  actual   ${a}`);
  }
}

function session(maxQueue = Infinity): { events: EventQueue; vm: Interpreter } {
  const events = new EventQueue();
  const vm = new Interpreter({
    events,
    maxQueue,
    bye: () => events.push({ t: "print", text: "bye", kind: "info" }),
  });
  return { events, vm };
}

function run(src: string): DrawEvent[] {
  const { events, vm } = session();
  for (const line of src.split("\n")) {
    vm.submitLine(line);
    while (vm.step(Infinity) !== "idle") {
      // unlimited time and queue: one call finishes
    }
  }
  return events.drain();
}

function transcript(src: string): string[] {
  const out: string[] = [];
  for (const e of run(src)) {
    if (e.t !== "print") continue;
    out.push(e.kind === "error" ? `! ${e.text}` : e.kind === "info" ? `~ ${e.text}` : e.text);
  }
  return out;
}

/** Number of lines drawn (pen-down moves). */
function linesDrawn(src: string): number {
  return run(src).filter((e) => e.t === "move" && e.pen).length;
}

// Reader --------------------------------------------------------------------

check("read words and nested lists", read("fd 10 [a [b c]] ; comment"), ["fd", "10", ["a", ["b", "c"]]]);
check("read keeps infix inside words", read("print 3+4"), ["print", "3+4"]);
check("read joins ~ lines", read("print sum 1 ~\n2"), ["print", "sum", "1", "2"]);
check("incomplete: open bracket", incomplete("repeat 4 [fd 10"), true);
check("incomplete: trailing ~", incomplete("print 1 ~"), true);
check("incomplete: bracket in comment", incomplete("print 1 ; ["), false);
check("incomplete: complete line", incomplete("repeat 4 [fd 10 rt 90]"), false);

// Values and printing -------------------------------------------------------

const cases: readonly (readonly [string, string, readonly string[]])[] = [
  ["print number", "print 3", ["3"]],
  ["print list drops outer brackets", "print [a [b c] d]", ["a [b c] d"]],
  ["show keeps brackets", "show [a [b c] d]", ["[a [b c] d]"]],
  ["print empty list", "print []", [""]],
  ["quoted word", 'print "hello', ["hello"]],
  ["quoted word keeps infix characters", 'print "a+b', ["a+b"]],
  ["empty word", 'print emptyp "', ["true"]],
  ["variadic print", '(print 1 [2 3] "four)', ["1 2 3 four"]],
  ["variadic show", "(show [a] 1)", ["[a] 1"]],

  // Arithmetic, precedence, minus
  ["infix precedence", "print 2 + 3 * 4", ["14"]],
  ["parentheses", "print (2 + 3) * 4", ["20"]],
  ["left associative", "print 10 - 4 - 3", ["3"]],
  ["division", "print 10 / 4", ["2.5"]],
  ["fifteen significant digits", "print 10 / 3", ["3.33333333333333"]],
  ["float noise rounded away", "print 0.1 + 0.2", ["0.3"]],
  ["negative literal", "print -3", ["-3"]],
  ["minus without spaces subtracts", "print 7-2", ["5"]],
  ["minus with spaces subtracts", "print 7 - 2", ["5"]],
  ["minus before a number is a new input", "print sum 3 -2", ["1"]],
  ["unary minus on a variable", 'make "x 4\nprint -:x', ["-4"]],
  ["unary minus in parentheses", "print (- 3)", ["-3"]],
  ["negation binds tightest", "print -2 * 3", ["-6"]],
  ["exponent", "print 1e3 + 1", ["1001"]],
  ["negative exponent", "print 2e-1 * 10", ["2"]],
  ["variadic sum", "print (sum 1 2 3 4)", ["10"]],
  ["sum of nothing", "print (sum)", ["0"]],
  ["product", "print product 6 7", ["42"]],
  ["one-input quotient", "print (quotient 4)", ["0.25"]],
  ["remainder takes the dividend's sign", "print remainder -7 2", ["-1"]],
  ["modulo takes the divisor's sign", "print modulo -7 2", ["1"]],
  ["round halves away from zero", "print round 2.5\nprint round -2.5", ["3", "-3"]],
  ["int truncates", "print int -3.7", ["-3"]],
  ["sqrt", "print sqrt 16", ["4"]],
  ["power", "print power 2 10", ["1024"]],
  ["sin in degrees", "print sin 30", ["0.5"]],
  ["cos in degrees", "print cos 60", ["0.5"]],
  ["two-input arctan", "print (arctan 1 1)", ["45"]],
  ["random with a range", "print (random 5 5)", ["5"]],
  ["numeric words are numbers", 'print sum "3 4', ["7"]],
  ["word results are numbers", "print sum word 1 2 3", ["15"]],

  // Comparison and logic
  ["less than", "print 3 < 4", ["true"]],
  ["comparison binds loosest", "print 1 + 2 = 3", ["true"]],
  ["not equal", "print 3 <> 4", ["true"]],
  ["less or equal", "print 4 <= 4", ["true"]],
  ["equalp ignores case", 'print equalp "ABC "abc', ["true"]],
  ["equalp compares numbers by value", 'print equalp "3.0 3', ["true"]],
  ["equalp on lists", "print equalp [a [b]] [a [b]]", ["true"]],
  ["and or not", 'print and "true "false\nprint or "true "false\nprint not "false', ["false", "true", "true"]],
  ["predicates", 'print numberp 3\nprint numberp "abc\nprint wordp "abc\nprint listp []', ["true", "false", "true", "true"]],
  ["memberp", 'print memberp "b [a b c]\nprint memberp "z "xyz', ["true", "true"]],

  // Words and lists
  ["first and butfirst of a list", "print first [a b c]\nprint butfirst [a b c]", ["a", "b c"]],
  ["first and butfirst of a word", 'print first "hello\nprint bf "hello', ["h", "ello"]],
  ["last and butlast", "print last [a b c]\nprint bl [a b c]", ["c", "a b"]],
  ["first of a number", "print first 123", ["1"]],
  ["item", "print item 2 [a b c]", ["b"]],
  ["count", 'print count [a b c]\nprint count "hello', ["3", "5"]],
  ["fput and lput", 'show fput "a [b]\nshow lput "c [a b]', ["[a b]", "[a b c]"]],
  ["list", 'show list "a [b]', ["[a [b]]"]],
  ["sentence flattens one level", 'show (se "a [b c] [[d]])', ["[a b c [d]]"]],
  ["word", 'print word "abc 123', ["abc123"]],

  // Variables
  ["make and thing", 'make "size 50\nprint :size\nprint thing "size', ["50", "50"]],
  ["names ignore case", 'make "Size 5\nprint :SIZE', ["5"]],

  // Control
  ["repeat and repcount", "repeat 3 [print repcount]", ["1", "2", "3"]],
  ["nested repcount", "repeat 2 [repeat 2 [print repcount]]", ["1", "2", "1", "2"]],
  ["repeat zero times", "repeat 0 [print 1]", []],
  ["repcount outside repeat", "print repcount", ["-1"]],
  ["if true", 'if 1 < 2 [print "yes]', ["yes"]],
  ["if false", 'if 1 > 2 [print "yes]', []],
  ["three-input if", '(if "false [print 1] [print 2])', ["2"]],
  ["ifelse outputs", 'print ifelse 1 > 2 ["a] ["b]', ["b"]],
  ["run outputs", "print run [2 + 3]", ["5"]],
  ["run a word", 'make "x 2\nprint run ":x', ["2"]],
  ["comment", "print 1 ; not code", ["1"]],
  ["~ continues a line", "print sum 1 ~\n2", ["3"]],
  ["open bracket continues a line", "print [a\nb]", ["a b"]],
  ["several instructions per line", "print 1 print 2", ["1", "2"]],

  // Procedures
  ["define and call", "to square :n\noutput :n * :n\nend\nprint square 7", ["~ square defined", "49"]],
  ["no inputs", 'to hi\nprint "hello\nend\nhi', ["~ hi defined", "hello"]],
  ["stop", "to f :n\nif :n > 2 [stop]\nprint :n\nf :n + 1\nend\nf 1", ["~ f defined", "1", "2"]],
  [
    "output from inside a list",
    "to sign :x\nif :x < 0 [output -1]\nif :x = 0 [output 0]\noutput 1\nend\nprint sign -5\nprint sign 0\nprint sign 9",
    ["~ sign defined", "-1", "0", "1"],
  ],
  ["dynamic scope", "to outer :a\ninner\nend\nto inner\nprint :a\nend\nouter 42", ["~ outer defined", "~ inner defined", "42"]],
  ["local", 'make "x 1\nto f\nlocal "x\nmake "x 2\nprint :x\nend\nf\nprint :x', ["~ f defined", "2", "1"]],
  ["make in a procedure sets a global", 'to g\nmake "y 7\nend\ng\nprint :y', ["~ g defined", "7"]],
  ["make updates the visible variable", 'to f :v\nmake "v 9\nprint :v\nend\nf 1', ["~ f defined", "9"]],
  [
    "non-tail recursion",
    "to fact :n\nif :n = 0 [output 1]\noutput :n * fact :n - 1\nend\nprint fact 10",
    ["~ fact defined", "3628800"],
  ],
  [
    "tail recursion runs in constant space",
    'to countdown :n\nif :n = 0 [stop]\ncountdown :n - 1\nend\ncountdown 200000\nprint "done',
    ["~ countdown defined", "done"],
  ],
  [
    "tail call through if",
    'to down :n\nif :n > 0 [down :n - 1]\nend\ndown 200000\nprint "ok',
    ["~ down defined", "ok"],
  ],
  [
    "redefinition reaches existing callers",
    "to a\noutput 1\nend\nto b\nprint a\nend\nb\nto a\noutput 2\nend\nb",
    ["~ a defined", "~ b defined", "1", "~ a defined", "2"],
  ],
  [
    "redefinition with fewer inputs reparses callers",
    "to f :x\noutput :x\nend\nto g\nprint f 5\nend\ng\nto f\noutput 9\nend\ng",
    ["~ f defined", "~ g defined", "5", "~ f defined", "9", "! You don't say what to do with 5 in g"],
  ],
  ["errors name the procedure", "to f\nprint :nothing\nend\nf", ["~ f defined", "! nothing has no value in f"]],
  ["errors happen when the line is reached", "to f\nprint 1\nbar\nend\nf", ["~ f defined", "1", "! I don't know how to bar in f"]],
  ["erase", 'to f\nend\nerase "f\nf', ["~ f defined", "! I don't know how to f"]],
  ["empty procedure", "to nop\nend\nnop", ["~ nop defined"]],
  ["bye", "bye", ["~ bye"]],

  // Errors
  ["unknown procedure", "foo 3", ["! I don't know how to foo"]],
  ["not enough inputs", "print sum 1", ["! not enough inputs to sum"]],
  ["not enough inputs to an operator", "print 3 +", ["! not enough inputs to +"]],
  ["too much inside parentheses", "print (3 4)", ["! too much inside ()'s"]],
  ["unexpected ]", "print 3]", ["! unexpected ']'"]],
  ["unexpected )", "print 3)", ["! unexpected ')'"]],
  ["unused value", "3", ["! You don't say what to do with 3"]],
  ["unused list", "[a b]", ["! You don't say what to do with [a b]"]],
  ["extra input", "print sum 1 2 3", ["3", "! You don't say what to do with 3"]],
  ["command used as an input", "print fd 10", ["! fd didn't output to print"]],
  ["wrong kind of input", 'fd "ten', ["! fd doesn't like ten as input"]],
  ["no value", "print :nope", ["! nope has no value"]],
  ["if needs true or false", "if 1 [print 2]", ["! if doesn't like 1 as input"]],
  ["first of empty", "print first []", ["! first doesn't like [] as input"]],
  ["sqrt of negative", "print sqrt -1", ["! sqrt doesn't like -1 as input"]],
  ["quotient by zero", "print quotient 1 0", ["! quotient doesn't like 0 as input"]],
  ["primitives can't be redefined", "to fd", ["! fd is a primitive"]],
  ["stop at top level", "stop", ["! Can only use stop inside a procedure"]],
  ["output at top level", "output 1", ["! Can only use output inside a procedure"]],
  [
    "tail call keeps the unused-value check",
    "to five\noutput 5\nend\nto f\nfive\nend\nf",
    // UCBLogo adds "in f"; Phase 1 loses the procedure name here.
    ["~ five defined", "~ f defined", "! You don't say what to do with 5"],
  ],
  ["running continues after an error", "print :nope\nprint 2", ["! nope has no value", "2"]],

  // Turtle
  ["square returns home", "repeat 4 [fd 100 rt 90]\nshow pos\nprint heading", ["[0 0]", "0"]],
  ["right then forward", "rt 90 fd 50\nprint xcor\nprint ycor", ["50", "0"]],
  ["left wraps the heading", "lt 90\nprint heading", ["270"]],
  ["setheading normalises", "seth 450\nprint heading", ["90"]],
  ["setxy", "setxy 30 40\nshow pos", ["[30 40]"]],
  ["towards", "print towards [100 0]\nprint towards [0 -5]", ["90", "180"]],
  ["clearscreen goes home", "fd 10 rt 45 cs\nshow pos\nprint heading", ["[0 0]", "0"]],
  ["pen state", "pu\nprint pendownp\npd\nprint pendownp", ["false", "true"]],
];

for (const [name, src, expected] of cases) check(name, transcript(src), expected);

// Drawing events
check("square draws four lines", linesDrawn("repeat 4 [fd 100 rt 90]"), 4);
check("pen up draws nothing", linesDrawn("pu fd 10 pd fd 10"), 1);
check("home draws when the pen is down", linesDrawn("fd 10 home"), 2);
check(
  "prints stay in order with drawing",
  run("fd 10 print 1 fd 10").map((e) => e.t),
  ["move", "print", "move"],
);

// Prompts
{
  const { vm } = session();
  vm.submitLine("to f");
  check("prompt inside to", vm.prompt, ">");
  vm.submitLine("end");
  vm.submitLine("repeat 2 [");
  check("prompt while a bracket is open", vm.prompt, "~");
  vm.halt();
  check("halt resets the prompt", vm.prompt, "?");
}

// Back-pressure: with a short queue the program pauses until it's drained.
{
  const { events, vm } = session(10);
  vm.submitLine("repeat 100 [fd 1]");
  let moves = 0;
  let pauses = 0;
  let result: StepResult;
  do {
    result = vm.step(Infinity);
    if (result === "paused") pauses++;
    moves += events.drain().filter((e) => e.t === "move").length;
  } while (result !== "idle");
  check("back-pressure pauses", pauses > 0, true);
  check("back-pressure loses nothing", moves, 100);
}

// Time slices: an endless loop yields, and halt() stops it.
{
  const { vm } = session();
  vm.submitLine('forever [make "x 1]');
  check("endless loop yields at the deadline", vm.step(performance.now() + 5), "running");
  vm.halt();
  check("halt stops it", vm.running, false);
}

console.log(`logo: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
