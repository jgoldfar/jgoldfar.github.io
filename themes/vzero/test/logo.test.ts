/**
 * Logo interpreter tests (`make test`). Plain Node, no framework: each case
 * runs a program line by line, as typed at the prompt, and compares the
 * transcript (see `printed` for its markers).
 *
 * Expected results follow UCBLogo 6.x (themes/vzero/ROADMAP.md); a case that
 * knowingly differs says so.
 */
import { EventQueue, type DrawEvent } from "../assets/ts/logo/events.ts";
import { Interpreter, type StepResult } from "../assets/ts/logo/interpreter.ts";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseExamples, SUMMARY, SUMMARY_TOPICS, type Docs } from "../assets/ts/logo/help.ts";
import { PRIMS, type Prim } from "../assets/ts/logo/primitives.ts";
import { isLogoHash, MAX_SHARE, sharedProgram, shareHash } from "../assets/ts/logo/prefs.ts";
import { incomplete, literalAt, read, splitProgram } from "../assets/ts/logo/reader.ts";
import { DisplayList } from "../assets/ts/logo/display.ts";
import { toSVG } from "../assets/ts/logo/svg.ts";
import { DEFAULT_INK, DEFAULT_PEN, hex, MAX_WRAPS } from "../assets/ts/logo/turtle.ts";
import { listOf, LogoArray } from "../assets/ts/logo/types.ts";
import { jslogoCases } from "./jslogo-cases.ts";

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

function finish(vm: Interpreter): void {
  while (vm.step(Infinity) !== "idle") {
    // unlimited time and queue: one call finishes
  }
}

function run(src: string, setup?: (vm: Interpreter) => void): DrawEvent[] {
  const { events, vm } = session();
  setup?.(vm);
  for (const line of src.split("\n")) {
    vm.submitLine(line);
    finish(vm);
  }
  return events.drain();
}

/** Printed lines: "! " marks an error, "~ " information, "| " an echoed line of a loaded program. */
function printed(events: readonly DrawEvent[]): string[] {
  const mark = { out: "", error: "! ", info: "~ ", echo: "| " } as const;
  return events.flatMap((e) => (e.t === "print" ? [mark[e.kind] + e.text] : []));
}

function transcript(src: string, setup?: (vm: Interpreter) => void): string[] {
  return printed(run(src, setup));
}

type Case = readonly [name: string, src: string, expected: readonly string[]];

/**
 * Every transcript case, for `make conformance` (test/conformance.ts),
 * which runs them under real UCBLogo: written to $LOGO_CORPUS if set.
 */
const corpus: { group: string; name: string; src: string; expected: readonly string[] }[] = [];

/** Checks each case's transcript, and records it in the corpus. */
function suite(group: string, list: readonly Case[], label = (n: string): string => n): void {
  for (const [name, src, expected] of list) {
    corpus.push({ group, name, src, expected });
    check(label(name), transcript(src), expected);
  }
}

/** A program given to load(), as the Examples menu does. */
function loaded(src: string): DrawEvent[] {
  const { events, vm } = session();
  vm.load(src);
  finish(vm);
  return events.drain();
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
    ["~ f defined", "~ g defined", "5", "~ f defined", "9", "! You don't say what to do with 5 in g", "! [print f 5]"],
  ],
  ["errors name the procedure", "to f\nprint :nothing\nend\nf", ["~ f defined", "! nothing has no value in f", "! [print :nothing]"]],
  ["errors happen when the line is reached", "to f\nprint 1\nbar\nend\nf", ["~ f defined", "1", "! I don't know how to bar in f", "! [bar]"]],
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
  ["unexpected ) where an input should be", "print sum 1 )", ["! unexpected ')'"]],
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
    // The error belongs to f, whose frame five replaced.
    ["~ five defined", "~ f defined", "! You don't say what to do with 5 in f", "! [five]"],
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

  // Pen and colour (Phase 3). The starting ink is the site's, not black: a deviation.
  ["default pen colour", "show pencolor", ["[13 38 43]"]],
  ["pen colour by number", "setpc 4\nprint pc", ["4"]],
  ["pen colour by rgb", "setpencolor [100 50 0]\nshow pencolor", ["[100 50 0]"]],
  ["pen colour index too big", "setpc 256", ["! setpc doesn't like 256 as input"]],
  ["pen colour not an integer", "setpc 1.5", ["! setpc doesn't like 1.5 as input"]],
  ["pen colour rgb out of range", "setpc [0 0 101]", ["! setpc doesn't like [0 0 101] as input"]],
  ["pen colour rgb needs three", "setpc [0 0]", ["! setpc doesn't like [0 0] as input"]],
  ["palette standard colour", "show palette 14", ["[100 64 0]"]],
  ["setpalette", "setpalette 8 [10 20 30]\nshow palette 8", ["[10 20 30]"]],
  ["setpalette keeps 0-7", "setpalette 7 [0 0 0]", ["! setpalette doesn't like 7 as input"]],
  ["unset palette entry is black", "show palette 200", ["[0 0 0]"]],
  ["default pen size", "show pensize", ["[1 1]"]],
  ["pen size by number", "setpensize 3\nshow pensize", ["[3 3]"]],
  ["pen size by list", "setpensize [2 4]\nshow pensize", ["[2 2]"]],
  ["pen size negative", "setpensize -1", ["! setpensize doesn't like -1 as input"]],
  ["default pen mode", "print penmode", ["paint"]],
  ["penerase puts the pen down", "pu penerase\nprint penmode\nprint pendownp", ["erase", "true"]],
  ["penreverse then penpaint", "px ppt\nprint penmode", ["paint"]],
  ["pendown keeps the mode", "pe pu pd\nprint penmode", ["erase"]],
  ["default background", "show background", ["[98 98 96]"]],
  ["setbackground", "setbg 1\nprint bg", ["1"]],
  ["clearscreen keeps the pen", "setpc 2 setpensize 5 cs\nprint pc\nshow pensize", ["2", "[5 5]"]],
  ["label needs an input", "label", ["! not enough inputs to label"]],
  ["arc leaves the turtle", "rt 30 arc 90 50\nshow pos\nprint heading", ["[0 0]", "30"]],

  // The screen's edge (Phase 3): 300 x 300 steps, WRAP by default.
  ["default turtle mode", "print turtlemode", ["wrap"]],
  ["wrap at the right edge", "setxy 160 0\nshow pos", ["[-140 0]"]],
  ["wrap several times", "fd 1000\nshow pos", ["[0 100]"]],
  ["fence stops at the edge", "fence\nfd 200\nshow pos", ["! turtle out of bounds", "[0 0]"]],
  ["window lets the turtle go", "window\nsetxy 1000 0\nshow pos", ["[1000 0]"]],
  ["wrap brings the turtle back", "window setxy 400 0 wrap\nshow pos", ["[100 0]"]],
  ["fence refuses a turtle outside", "window setxy 400 0 fence\nprint turtlemode", ["! turtle out of bounds", "window"]],
  ["a long slanted move finishes on screen", "rt 1 fd 1e9\nprint and (abs xcor) <= 150 (abs ycor) <= 150", ["true"]],
  ["default screen size", "show screensize", ["[300 300]"]],
  ["a bigger screen", "setscreensize 1000\nsetxy 400 0\nshow pos", ["[400 0]"]],
  ["a wide screen", "setscreensize [600 200]\nsety 150\nshow pos", ["[0 -50]"]],
  ["a smaller screen brings the turtle back", "setxy 100 0 setscreensize 100\nshow pos", ["[0 0]"]],
  ["screen size too small", "setscreensize 5", ["! setscreensize doesn't like 5 as input"]],
  ["default scrunch", "show scrunch", ["[1 1]"]],
  ["scrunch moves the edge", "setscrunch 2 1\nsetxy 100 0\nshow pos", ["[-50 0]"]],
  ["scrunch must be positive", "setscrunch 0 1", ["! setscrunch doesn't like 0 as input"]],
];

suite("cases", cases);

// Drawing events
check("square draws four lines", linesDrawn("repeat 4 [fd 100 rt 90]"), 4);
check("pen up draws nothing", linesDrawn("pu fd 10 pd fd 10"), 1);
check("home draws when the pen is down", linesDrawn("fd 10 home"), 2);
check(
  "prints stay in order with drawing",
  run("fd 10 print 1 fd 10").map((e) => e.t),
  ["move", "print", "move"],
);

// Pen, colour, arc and label events (what the sheet draws from).
const only = <T extends DrawEvent["t"]>(t: T, src: string): Extract<DrawEvent, { t: T }>[] =>
  run(src).filter((e): e is Extract<DrawEvent, { t: T }> => e.t === t);
check("default pen is the site ink", DEFAULT_PEN, { t: "pen", color: hex(DEFAULT_INK), width: 1, mode: "paint" });
check("site ink in hex", hex(DEFAULT_INK), "#21616e");
check("setpc emits the resolved colour", only("pen", "setpc 4"), [{ t: "pen", color: "#ff0000", width: 1, mode: "paint" }]);
check("rgb colours scale 0-100", only("pen", "setpc [100 50 0]").map((e) => e.color), ["#ff8000"]);
check("pen size and mode in the event", only("pen", "setpensize 3 pe").at(-1), { t: "pen", color: "#21616e", width: 3, mode: "erase" });
check(
  "setpalette recolours a pen using that entry",
  only("pen", "setpc 8 setpalette 8 [100 0 0] setpalette 9 [0 0 100]").map((e) => e.color),
  ["#9c613b", "#ff0000"],
);
check("setbackground emits the paper colour", only("bg", "setbg 2"), [{ t: "bg", color: "#00ff00" }]);
check("arc event", only("arc", "rt 90 arc 90 -50"), [{ t: "arc", x: 0, y: 0, rx: 50, ry: 50, h: 90, a: 90 }]);
check("wrap splits the line", linesDrawn("setxy 160 0"), 2);
check("wrap jumps to the other edge", only("jump", "setxy 160 0"), [{ t: "jump", x: -150, y: 0 }]);
check("wrap: a long move is capped", linesDrawn("rt 1 fd 1e9") <= MAX_WRAPS + 1, true);
check("scrunched moves are in screen units", only("move", "setscrunch 2 1 setxy 50 0"), [
  { t: "move", pen: true, x0: 0, y0: 0, x1: 100, y1: 0 },
]);
check("setscrunch moves the turtle on screen", only("jump", "setxy 10 10 setscrunch 2 1"), [{ t: "jump", x: 20, y: 10 }]);
check("setscreensize event", only("screen", "setscreensize [600 200]"), [{ t: "screen", w: 600, h: 200 }]);
check("arc with the pen up draws nothing", only("arc", "pu arc 90 50").length, 0);
check("label event, even with the pen up", only("label", "pu setxy 10 20 label [hi there]"), [
  { t: "label", x: 10, y: 20, text: "hi there" },
]);
check("fill event at the turtle, pen up or down", only("fill", "rt 90 pu fd 20 fill"), [{ t: "fill", x: 20, y: 0 }]);

// The display list and SVG (what the sheet redraws and saves).
const recorded = (src: string): DisplayList => {
  const list = new DisplayList();
  for (const e of run(src)) list.apply(e);
  return list;
};
const svgOf = (src: string): string[] =>
  toSVG(recorded(src), { width: 300, height: 300, background: "#fafaf5", minWidth: 1, labelSize: 10, font: "mono" }).split("\n");
const STROKE = 'fill="none" stroke="#21616e" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"';
check("svg of one line", svgOf("fd 10"), [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-150 -150 300 300" width="300" height="300">',
  '<rect x="-150" y="-150" width="300" height="300" fill="#fafaf5"/>',
  `<path d="M0 0L0 -10" ${STROKE}/>`,
  "</svg>",
]);
check("svg joins lines, moves over gaps", svgOf("fd 10 rt 90 fd 10 pu fd 10 pd fd 10").slice(2, -1), [
  `<path d="M0 0L0 -10L10 -10M20 -10L30 -10" ${STROKE}/>`,
]);
check(
  "svg: a new pen starts a new path",
  svgOf("fd 10 setpc 4 setpensize 3 fd 10").filter((l) => l.startsWith("<path")).map((l) => /stroke="([^"]+)" stroke-width="([^"]+)"/.exec(l)?.slice(1)),
  [["#21616e", "1"], ["#ff0000", "3"]],
);
check("svg: erasing draws in the background", svgOf("pe fd 10")[2]?.includes('stroke="#fafaf5"'), true);
check("svg arc, clockwise from the heading", svgOf("rt 90 arc 90 50")[2], `<path d="M50 0A50 50 0 0 1 0 50" ${STROKE}/>`);
check("svg: a whole circle is an ellipse", svgOf("arc 360 20")[2], `<ellipse cx="0" cy="0" rx="20" ry="20" ${STROKE}/>`);
check(
  "svg label, upright and escaped",
  svgOf('pu setxy 10 20 label "a<b')[2],
  '<text x="10" y="-20" font-family="mono" font-size="10" fill="#21616e">a&lt;b</text>',
);
check("display list counts lines and arcs", recorded("fd 10 arc 90 10 label 1").drawn, 2);
check(
  "display list summary, for the canvas's description",
  recorded('label "hi fill filled 2 [fd 10 rt 90 fd 10] label [a b]').summary(),
  { labels: ["hi", "a b"], fills: 2 },
);
check("display list knows about fills", recorded("fill").has((e) => e.t === "fill"), true);
check("clearscreen forgets the fills", recorded("fill cs").has((e) => e.t === "fill"), false);
check("svg after clearscreen keeps the pen", svgOf("setpc 4 fd 10 cs fd 5")[2]?.includes('d="M0 0L0 -5" fill="none" stroke="#ff0000"'), true);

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

// Phase 2: reader ------------------------------------------------------------

check("read: bars make one word", read('print "|hello world|'), ["print", '"hello world']);
check("read: backslash escapes", read("a\\ b c"), ["a b", "c"]);
check("read: array", read("{a b}"), [new LogoArray(["a", "b"])]);
check("read: array origin", read("{a}@0"), [new LogoArray(["a"], 0)]);
check("incomplete: open bars", incomplete('print "|a'), true);
check("incomplete: open brace", incomplete("make \"a {1"), true);
check("incomplete: bracket inside bars", incomplete('print "|[|'), false);

// Phase 2: the core language ---------------------------------------------------

const phase2: readonly (readonly [string, string, readonly string[]])[] = [
  // Bars, backslashes, arrays
  ["bars make one word", 'print "|hello world|', ["hello world"]],
  ["backslash makes a space ordinary", 'print "a\\ b', ["a b"]],
  ["bars protect parentheses", 'print "|(a)|', ["(a)"]],
  ["barred words in a list", "show [|a b| c]", ["[a b c]"]],
  ["count of a barred word", 'print count "|a b|', ["3"]],
  ["array item and setitem", 'make "a {x y z}\nprint item 2 :a\nsetitem 2 :a "q\nshow :a', ["y", "{x q z}"]],
  ["array origin", "show {a b}@0\nprint item 0 {a b}@0", ["{a b}", "a"]],
  ["array primitive", 'make "a (array 3 0)\nsetitem 0 :a 5\nshow :a', ["{5 [] []}"]],
  ["list to array and back", "show listtoarray [1 2]\nshow arraytolist {1 2}", ["{1 2}", "[1 2]"]],
  ["arrays equal only themselves", 'print equalp {a} {a}\nmake "a {a}\nprint equalp :a :a', ["false", "true"]],
  ["array predicates", "print count {a b c}\nprint arrayp {}\nprint emptyp {}", ["3", "true", "false"]],
  ["setitem out of range", "setitem 4 {a b} 1", ["! setitem doesn't like 4 as input"]],

  // Loops
  ["for counts up", "for [i 1 3] [print :i]", ["1", "2", "3"]],
  ["for with a step", "for [i 10 0 -5] [print :i]", ["10", "5", "0"]],
  ["for counts down by default", "for [i 3 1] [print :i]", ["3", "2", "1"]],
  ["for limits from expressions", 'make "n 2\nfor [i 1 :n] [print :i]\nfor [j 1 [1 + 1]] [print :j]', ["1", "2", "1", "2"]],
  ["for variable is local", 'for [i 1 2] [print :i]\nprint namep "i', ["1", "2", "false"]],
  ["while", 'make "i 0\nwhile [:i < 3] [make "i :i + 1 print :i]', ["1", "2", "3"]],
  ["until", 'make "i 0\nuntil [:i = 2] [make "i :i + 1 print :i]', ["1", "2"]],
  ["do.while runs once first", 'make "i 5\ndo.while [print :i] [:i < 3]', ["5"]],
  ["do.until", 'make "i 0\ndo.until [make "i :i + 1] [:i = 3]\nprint :i', ["3"]],
  ["while needs true or false", "while [3] [print 1]", ["! while doesn't like 3 as input"]],
  [
    "output inside while leaves the procedure",
    'to seek :x\nmake "i 0\nwhile ["true] [make "i :i + 1 if :i = :x [output :i]]\nend\nprint seek 4',
    ["~ seek defined", "4"],
  ],
  [
    "stop inside for leaves the procedure",
    'to f\nfor [i 1 10] [if :i = 3 [stop] print :i]\nprint "never\nend\nf',
    ["~ f defined", "1", "2"],
  ],

  // Choices
  ["case outputs", 'print case 3 [[[1 2] "small] [[3 4] "medium] [else "large]]', ["medium"]],
  ["case else", 'print case 9 [[[1 2] "small] [else "large]]', ["large"]],
  ["case runs commands", 'case "b [[[a] print 1] [[b c] print 2]]', ["2"]],
  ["case with no match", 'case 1 [[[2] print "no]]', []],
  ["cond outputs", 'make "x 5\nprint cond [[[:x < 0] "neg] [[:x = 0] "zero] [else "pos]]', ["pos"]],
  ["cond runs commands", 'cond [[[1 = 1] print "yes] [else print "no]]', ["yes"]],
  ["test and iftrue", 'test 3 > 2\niftrue [print "yes]\niffalse [print "no]', ["yes"]],
  // make conformance runs each line in its own CATCH, which UCBLogo's TEST
  // doesn't outlive; these keep TEST and IFTRUE on one line, to compare.
  ["test and iftrue on one line", 'test 3 > 2 iftrue [print "yes] iffalse [print "no]', ["yes"]],
  // As UCBLogo (make conformance): an unknown name ending in digits is a call with a number.
  ["fd50 is fd 50", "fd50\nshow ycor\nrt90 show heading", ["50", "90"]],
  ["fd50 of your own comes first", 'to fd50\nprint "mine\nend\nfd50\nshow ycor', ["~ fd50 defined", "mine", "0"]],
  ["digits after an unknown name", "foo50", ["! I don't know how to foo50"]],
  ["iftrue needs a test", "iftrue [print 1]", ["! iftrue without TEST"]],

  // Catch, throw, error
  ["throw a value to catch", 'print catch "done [repeat 10 [if repcount = 3 [(throw "done repcount)]]]', ["3"]],
  ["catch outputs its list's value", 'print catch "x [3 + 4]', ["7"]],
  ["uncaught throw", 'throw "nowhere', ["! Can't find catch tag for nowhere"]],
  ["catch error", 'catch "error [print 1 print :nope print 2]\nprint "after', ["1", "after"]],
  ["catch error in parsing", 'catch "error [nosuch 1]\nprint "after', ["after"]],
  ["error describes it", 'catch "error [print :nope]\nshow error', ["[11 nope has no value [] []]"]],
  [
    "error names the procedure and line",
    'to f\nprint :nope\nend\ncatch "error [f]\nshow error',
    ["~ f defined", "[11 nope has no value f [print :nope]]"],
  ],
  ["error is taken once", 'catch "error [print :nope]\nignore error\nshow error', ["[]"]],
  ["throw error", 'catch "error [(throw "error [oops])]\nprint item 2 error', ["oops"]],
  ["uncaught throw error", '(throw "error [my problem])', ["! my problem"]],
  ["throw toplevel", 'to f\nprint 1\nthrow "toplevel\nprint 2\nend\nf\nprint 3', ["~ f defined", "1", "3"]],

  // Tail calls through OUTPUT
  [
    "output tail call runs in constant space",
    'to loop :n\nif :n = 0 [output "done]\noutput loop :n - 1\nend\nprint loop 200000',
    ["~ loop defined", "done"],
  ],
  [
    "output tail call from inside if",
    'to down :n\nif :n > 0 [output down :n - 1]\noutput "zero\nend\nprint down 200000',
    ["~ down defined", "zero"],
  ],
  [
    "output tail call must output",
    "to nada\nend\nto f\noutput nada\nend\nprint f",
    ["~ nada defined", "~ f defined", "! nada didn't output to output in f", "! [output nada]"],
  ],
  [
    "non-tail recursion still overflows",
    "to deep :n\noutput 1 + deep :n + 1\nend\nprint deep 1",
    ["~ deep defined", "! Stack overflow in deep", "! [output 1 + deep :n + 1]"],
  ],

  // Optional and rest inputs, define, text
  [
    "optional and rest inputs",
    "to f :a [:b 10] [:c]\nshow (list :a :b :c)\nend\nf 1\n(f 1 2)\n(f 1 2 3 4)",
    ["~ f defined", "[1 10 []]", "[1 2 []]", "[1 2 [3 4]]"],
  ],
  ["defaults see earlier inputs", "to g :a [:b :a * 2]\nprint :b\nend\ng 5", ["~ g defined", "10"]],
  ["default input count", "to h [:x 1] 1\nprint :x\nend\nh 7", ["~ h defined", "7"]],
  ["rest input", "to f [:more]\nprint count :more\nend\n(f 1 2 3)\nf", ["~ f defined", "3", "0"]],
  ["too many inputs", "to f :a\nend\n(f 1 2)", ["~ f defined", "! too many inputs to f"]],
  ["define and text", 'define "sq [[n] [output :n * :n]]\nprint sq 5\nshow text "sq', ["25", "[[n] [output :n * :n]]"]],
  ["text of optional inputs", 'to f :a [:b 2]\nend\nshow text "f', ["~ f defined", "[[a [b 2]]]"]],
  ["define a primitive", 'define "fd [[] []]', ["! fd is a primitive"]],
  ["bad input on a to line", "to f a", ["! to doesn't like a as input"]],

  // Apply and invoke
  ["apply a primitive", 'print apply "sum [1 2 3]', ["6"]],
  ["invoke", 'print (invoke "word "a "b)', ["ab"]],
  ["named-slot template", "print apply [[x y] :x * :y] [6 7]", ["42"]],
  ["explicit-slot template", "print invoke [? * 2] 21\nprint apply [?1 - ?2] [10 3]", ["42", "7"]],
  ["procedure-text template", "print apply [[x] [output :x + 1]] [1]", ["2"]],
  ["apply a procedure", "to sq :n\noutput :n * :n\nend\nprint apply \"sq [4]", ["~ sq defined", "16"]],
  ["apply with too many inputs", 'apply "fd [1 2]', ["! too many inputs to fd"]],
  ["apply an unknown name", 'print apply "nosuch []', ["! I don't know how to nosuch"]],
  ["? outside a template", "print ?", ["! ? can only be used in a template"]],

  // Running and printing
  ["runresult", "show runresult [3 + 4]\nshow runresult [print 1]", ["[7]", "1", "[]"]],
  ["type joins a line", 'type "a type "b print "c', ["abc"]],
  ["type is flushed at the end", "(type 1 2)", ["12"]],
  [
    "errors show the offending line",
    "to f\nprint sum 1\nend\nf",
    ["~ f defined", "! not enough inputs to sum in f", "! [print sum 1]"],
  ],

  // Word and list library
  ["firsts and butfirsts", "show firsts [[a b] [c d]]\nshow bfs [[a b] [c d]]", ["[a c]", "[[b] [d]]"]],
  ["reverse", 'show reverse [1 2 3]\nprint reverse "abc', ["[3 2 1]", "cba"]],
  ["member", 'show member "b [a b c]\nprint member "l "hello', ["[b c]", "llo"]],
  ["remove", 'show remove "a [a b a c]', ["[b c]"]],
  ["remdup keeps the last", "show remdup [a b a c]", ["[b a c]"]],
  ["case conversion", 'print lowercase "ABC\nprint uppercase "abc', ["abc", "ABC"]],
  ["ascii and char", 'print ascii "A\nprint char 66', ["65", "B"]],
  ["iseq and rseq", "show iseq 3 1\nshow rseq 0 1 5", ["[3 2 1]", "[0 0.25 0.5 0.75 1]"]],
  ["form", "print form 3.14159 8 2", ["    3.14"]],
  ["combine", 'show combine "a [b]\nprint combine "a "b', ["[a b]", "ab"]],
  ["substringp and beforep", 'print substringp "ell "Hello\nprint beforep "apple "banana', ["true", "true"]],
  ["push and pop", 'make "s []\npush "s 1\npush "s 2\nprint pop "s\nshow :s', ["2", "[1]"]],
  ["queue and dequeue", 'make "q []\nqueue "q 1\nqueue "q 2\nprint dequeue "q', ["1"]],
  ["parse", 'show parse "|fd 10|', ["[fd 10]"]],
  ["quoted", 'show quoted "a', ['"a']],
  ["localmake", 'to f\nlocalmake "z 3\nprint :z\nend\nf\nprint namep "z', ["~ f defined", "3", "false"]],
  ["name", 'name 5 "x\nprint :x', ["5"]],
  ["procedure predicates", 'print procedurep "fd\nprint primitivep "fd\nprint definedp "fd', ["true", "true", "false"]],
];

suite("phase2", phase2);

// Hardening (ROADMAP.md, Phase 2) -------------------------------------------

const hardening: readonly (readonly [string, string, readonly string[]])[] = [
  // Nothing builds more than MAX_BUILD items in one instruction.
  ["iseq cap", "show iseq 1 1e9", ["! iseq doesn't like 1000000000 as input"]],
  ["iseq past safe integers", "show iseq 1e17 1e17", ["! iseq doesn't like 100000000000000000 as input"]],
  ["iseq at the cap", "print count iseq 1 1000000", ["1000000"]],
  ["rseq cap", "show rseq 0 1 2000000", ["! rseq doesn't like 2000000 as input"]],
  ["array cap", 'make "a array 2000000', ["! array doesn't like 2000000 as input"]],
  ["form width cap", "print form 1 2000000 2", ["! form doesn't like 2000000 as input"]],

  // No circular arrays.
  ["setitem refuses the array itself", 'make "a array 1\nsetitem 1 :a :a', ["! setitem doesn't like {[]} as input"]],
  [
    "setitem refuses a value containing the array",
    'make "a array 1\nmake "b array 1\nsetitem 1 :b (list 1 :a)\nsetitem 1 :a :b',
    ["! setitem doesn't like {[1 {[]}]} as input"],
  ],
  ["setitem allows sharing", 'make "a {x}\nmake "b array 2\nsetitem 1 :b :a\nsetitem 2 :b :a\nshow :b', ["{{x} {x}}"]],
  [
    "setitem searches shared lists once",
    'make "x [a]\nrepeat 40 [make "x list :x :x]\nsetitem 1 array 1 :x\nprint "ok',
    ["ok"],
  ],

  // The engine's limits are Logo errors.
  ["printing too deep a list", 'make "x []\nrepeat 100000 [make "x (list :x)]\nshow :x', ["! Stack overflow"]],
  [
    "engine limits can be caught",
    'make "x []\nrepeat 100000 [make "x (list :x)]\ncatch "error [show :x]\nprint item 1 error',
    ["2"],
  ],

  // Calls parsed before a redefinition.
  [
    "redefined with more inputs",
    'make "b "oops\nto f :a\nend\nrepeat 2 [f 1 define "f [[a b] [print :b]]]',
    ["~ f defined", "! not enough inputs to f"],
  ],
  ["redefined with fewer inputs", "to g :a :b\nend\nrepeat 2 [g 1 2 define \"g [[a] []]]", ["~ g defined", "! too many inputs to g"]],

  // Names a call can't reach.
  ["to refuses an infix name", "to a+b", ["! to doesn't like a+b as input"]],
  ["to refuses a quoted name", 'to "f', ['! to doesn\'t like "f as input']],
  ["to refuses a slot name", "to ?1", ["! to doesn't like ?1 as input"]],
  ["to refuses end", "to end", ["! to doesn't like end as input"]],
  ["define refuses to", 'define "to [[] []]', ["! to is a primitive"]],
  ["dotted names are fine", "to my.shape\nend\nmy.shape", ["~ my.shape defined"]],

  // Clause bodies keep their bars (and their identity, for the parse cache).
  ["case keeps bars", 'case 1 [[[1] print "|(a)|]]', ["(a)"]],
  ["cond keeps bars", 'cond [[["true] print "|(b)|]]', ["(b)"]],
];

suite("hardening", hardening);

// Shallow binding (ROADMAP.md, Phase 4) ----------------------------------------

const binding: readonly (readonly [string, string, readonly string[]])[] = [
  [
    "inputs are restored after an error",
    'make "x 1\nto f :x\nprint :nope\nend\nf 5\nprint :x',
    ["~ f defined", "! nope has no value in f", "! [print :nope]", "1"],
  ],
  ["inputs are restored after a throw", 'make "x 1\nto f :x\nthrow "out\nend\ncatch "out [f 5]\nprint :x', ["~ f defined", "1"]],
  [
    "a tail call still sees its caller's variables",
    'to a :x\nlocal "y\nmake "y 7\nb\nend\nto b\nprint :x + :y\nend\na 1\nprint namep "y',
    ["~ a defined", "~ b defined", "8", "false"],
  ],
  [
    "local in a tail call hides the caller's",
    'to r\nlocal "x\nmake "x 5\nc\nend\nto c\nlocal "x\nprint namep "x\nend\nr',
    ["~ r defined", "~ c defined", "false"],
  ],
  ["local twice starts over", 'to f\nlocal "x\nmake "x 3\nlocal "x\nprint :x\nend\nf', ["~ f defined", "! x has no value in f", "! [print :x]"]],
  ["template inputs are restored", 'make "x 1\nprint apply [[x] :x * 2] [21]\nprint :x', ["42", "1"]],
  [
    "make reaches the innermost binding",
    'make "v 1\nto f :v\ng\nprint :v\nend\nto g\nmake "v 2\nend\nf 9\nprint :v',
    ["~ f defined", "~ g defined", "2", "1"],
  ],
];

suite("binding", binding);

/** The trail's length (internal), to show loops through tail calls stay bounded. */
const trail = (vm: Interpreter): number => (vm as unknown as { trailNames: unknown[] }).trailNames.length;

/** Runs `line` in slices, returning the longest the trail got. */
function maxTrail(setup: string, line: string): number {
  const { vm } = session();
  for (const l of setup.split("\n")) {
    vm.submitLine(l);
    finish(vm);
  }
  vm.submitLine(line);
  let most = 0;
  for (let i = 0; i < 20 && vm.step(performance.now() + 2) === "running"; i++) most = Math.max(most, trail(vm));
  vm.halt();
  check(`halt restores every binding (${line})`, trail(vm), 0);
  return most;
}

check(
  "mutual tail recursion through different names stays bounded",
  maxTrail('to ping :a\nif :a = 0 [output "done]\noutput pong :a - 1\nend\nto pong :b\noutput ping :b\nend', "ignore ping 10000000") <= 2,
  true,
);
check(
  "output tail calls from inside FOR stay bounded",
  // 3: a new FOR saves :i just before the tail call compacts it away.
  maxTrail('to f :n\nfor [i 1 1] [if :n > 0 [output f :n - 1]]\noutput "end\nend', "ignore f 10000000") <= 3,
  true,
);
check("a tail-recursive loop with a local stays bounded", maxTrail('to loop :n\nlocal "t\nmake "t :n\nloop :n + 1\nend', "loop 1") <= 2, true);

// Adapted from jslogo (Apache-2.0; notice and changes in jslogo-cases.ts).
suite("jslogoCases", jslogoCases, (n) => `jslogo: ${n}`);

// Lists share their items (types.ts, LogoList): BUTFIRST and FPUT are O(1).
{
  const l = read("a |b c| d");
  check("butfirst is the same list each time", l.rest() === l.rest(), true);
  check("bar marks survive butfirst", [literalAt(l.rest(), 0), literalAt(l.rest(), 1)], [true, undefined]);
  const a = listOf(1, 2, 3);
  const b = a.cons(0); // extends a's store in place
  const c = a.cons(9); // must copy: b already took the slot
  const d = a.rest().cons(8); // must copy too
  check("fput shares safely", [a, b, c, d, a.rest()], [[1, 2, 3], [0, 1, 2, 3], [9, 1, 2, 3], [8, 2, 3], [2, 3]]);
  check("lput and butlast copy", [a.snoc(4), a.butLast(), a], [[1, 2, 3, 4], [1, 2], [1, 2, 3]]);
  check("empty list ends", [listOf().rest(), listOf(1).rest(), listOf().cons(1)], [[], [], [1]]);
}

const lists: readonly (readonly [string, string, readonly string[]])[] = [
  [
    "fput onto one list twice",
    'make "a [1 2 3]\nmake "b fput 0 :a\nmake "c fput 9 :a\nshow (list :a :b :c)',
    ["[[1 2 3] [0 1 2 3] [9 1 2 3]]"],
  ],
  ["fput onto a butfirst", 'make "a [1 2 3]\nmake "b fput "z bf :a\nshow (list :a :b)', ["[[1 2 3] [z 2 3]]"]],
  ["push shares the list", 'make "s [1]\nmake "t :s\npush "s 2\npush "t 3\nshow (list :s :t)', ["[[2 1] [3 1]]"]],
  ["member is the tail", 'show member "c [a b c d]\nshow member "x [a b]', ["[c d]", "[]"]],
  ["remdup keeps the rightmost", "show remdup [1 a A 1.0 [x] [x] b]", ["[1 A 1.0 [x] b]"]],
  // Words compare by text unless one is a number (UCBLogo, from make
  // conformance): a list's members are words, a typed numeral a number.
  [
    "numerals compared",
    'print 1 = 1.0\nprint equalp "1 "1.0\nprint memberp "1.0 [1]\nprint memberp 1 [1.0]\nshow remdup [1 1.0]',
    ["true", "false", "false", "true", "[1 1.0]"],
  ],
  ["remdup of a word", 'print remdup "abBa', ["Ba"]],
  ["butlast and lput", "show butlast [1 2 3]\nshow lput 4 [1 2 3]\nshow butlast [1]", ["[1 2]", "[1 2 3 4]", "[]"]],
  [
    "recursive length over bf",
    'to len :l\nif emptyp :l [output 0]\noutput 1 + len bf :l\nend\nprint len iseq 1 5000',
    ["~ len defined", "5000"],
  ],
  ["case after a bar word", 'print case "|a b| [[[|a b|] "|x y|]]', ["x y"]],
];
suite("lists", lists, (n) => `lists: ${n}`);

// Phase 5: templates over data, and primitives the jslogo corpus uses.
const phase5: readonly (readonly [string, string, readonly string[]])[] = [
  ["map", "show map [? * ?] [1 2 3]", ["[1 4 9]"]],
  ["map a procedure name", 'show map "first [[a b] [c d]]', ["[a c]"]],
  ["map a named-slot template", "show map [[x] :x + 1] [1 2]", ["[2 3]"]],
  ["map a procedure", "to sq :x\noutput :x * :x\nend\nshow map \"sq [1 2]", ["~ sq defined", "[1 4]"]],
  ["map several lists", "show (map [word ?1 ?2] [a b] [c d])", ["[ac bd]"]],
  ["map a word", 'show map [uppercase ?] "abc', ["ABC"]],
  ["map with #", "show map [list # ?] [a b]", ["[[1 a] [2 b]]"]],
  ["map lengths differ", "show (map [word ?1 ?2] [a b] [c])", ["! map doesn't like [c] as input"]],
  ["map needs a value", "show map [print ?] [1]", ["1", "! print didn't output to map"]],
  ["map.se", "show map.se [list ? ?] [1 2]", ["[1 1 2 2]"]],
  ["filter", 'show filter "numberp [a 1 b 2]', ["[1 2]"]],
  ["filter a word", 'show filter [memberp ? "aeiou] "banana', ["aaa"]],
  ["filter needs true or false", "show filter [?] [1]", ["! filter doesn't like 1 as input"]],
  ["find", "show find [? > 2] [1 3 5]\nshow find [? > 9] [1 3]", ["3", "[]"]],
  ["reduce", 'show reduce "sum [1 2 3 4]\nshow reduce "word "abc\nshow reduce "sum [5]', ["10", "abc", "5"]],
  ["reduce from the right", "show reduce [list ?1 ?2] [a b c]", ["[a [b c]]"]],
  ["reduce of nothing", 'show reduce "sum []', ["! reduce doesn't like [] as input"]],
  ["foreach", "foreach [a b] [print ?]", ["a", "b"]],
  ["foreach several lists", "(foreach [1 2] [a b] [print word ?1 ?2])", ["1a", "2b"]],
  ["foreach with #", "foreach [x y] [print #]", ["1", "2"]],
  ["foreach rejects a value", "foreach [1] [?]", ["! You don't say what to do with 1"]],
  ["cascade a count", "show cascade 5 [lput # ?] []\nshow cascade 3 [? * 2] 1", ["[1 2 3 4 5]", "8"]],
  ["cascade until", "show cascade [? > 100] [? * 2] 1", ["128"]],
  ["cascade side by side", "show (cascade 5 [?1 + ?2] 0 [?2 + 1] 1)", ["15"]],
  ["cascade with a final template", "show (cascade 3 [? + 1] 0 [? * 10])", ["30"]],
  ["# outside a template", "print #", ["! Can only use # inside a template"]],
  ["templates nest", "show map [map [first ?] ?] [[ab cd] [ef]]", ["[[a c] [e]]"]],
  ["bitwise", "print bitand 12 10\nprint bitor 12 10\nprint bitxor 12 10\nprint bitnot 0\nprint (bitand 7 6 3)", ["8", "14", "6", "-1", "2"]],
  ["shifts", "print ashift 1 4\nprint ashift -16 -2\nprint lshift -16 -28", ["16", "-4", "15"]],
  ["radians", "print radsin 0\nprint radcos 0\nprint radarctan 1", ["0", "1", "0.785398163397448"]],
  ["rerandom repeats", 'rerandom\nmake "a random 1000\nrerandom\nprint :a = random 1000', ["true"]],
  ["rerandom with a seed", '(rerandom 7)\nmake "a pick iseq 1 1000\n(rerandom 7)\nprint :a = pick iseq 1 1000', ["true"]],
  [
    "mdarray",
    'make "g mdarray [2 3]\nmdsetitem [2 3] :g "x\nshow :g\nprint mditem [2 3] :g\nshow (mdarray [2] 0)',
    ["{{[] [] []} {[] [] x}}", "x", "{[] []}"],
  ],
  ["mditem out of range", 'make "g mdarray [2 3]\nprint mditem [3 1] :g', ["! mditem doesn't like [3 1] as input"]],
  ["mdsetitem refuses a cycle", 'make "g mdarray [1 1]\nmdsetitem [1 1] :g :g', ["! mdsetitem doesn't like {{[]}} as input"]],
  ["runparse splits words", 'show runparse [print 3+4 "a(b) :x*2]', ['[print 3 + 4 "a ( b ) :x * 2]']],
  ["runparse keeps numerals", "show runparse [fd -10 3.0 1e3]", ["[fd -10 3 1000]"]],
  ["runparse of a word", 'show runparse "3*4', ["[3 * 4]"]],
  ["runparse runs the same", "print run runparse [3+4*2]", ["11"]],
  ["runparse unary minus", "show runparse [print -:x]", ["[print minus :x]"]],
  [
    ".maybeoutput",
    'to f :x\n.maybeoutput run :x\nprint "after\nend\nprint f [3]\nf [print "hi]',
    ["~ f defined", "3", "hi"],
  ],
  ["backquote", "show `[a ,[sum 1 2] ,@[bf [x y z]] b]", ["[a 3 y z b]"]],
  ["backquote in sublists", "show `[[a ,[1 + 1]] [[,[2 * 2]]]]", ["[[a 2] [[4]]]"]],
  ["backquote word shorthand", 'make "x 5\nmake "l [p q]\nshow `[a ,:x ,@:l]', ["[a 5 p q]"]],
  ["backquote ,@ puts a word in whole", "show `[,@[3] ,@[\"a]]", ["[3 a]"]],
  ["backquote needs a value", "show `[,[print 1]]", ["1", "! print didn't output to `"]],
];
suite("phase5", phase5, (n) => `phase 5: ${n}`);

const workspace: readonly (readonly [string, string, readonly string[]])[] = [
  ["po", "to sq :x\noutput :x * :x\nend\npo \"sq", ["~ sq defined", "to sq :x", "output :x * :x", "end", ""]],
  [
    "po of several",
    "to a\nrepeat 2 [print 1]\nend\nto b :x [:y 2]\nprint :x\nend\npo [a b]",
    ["~ a defined", "~ b defined", "to a", "repeat 2 [print 1]", "end", "", "to b :x [:y 2]", "print :x", "end", ""],
  ],
  ["pots", "to a\nend\nto b :x [:y 2]\nend\npots", ["~ a defined", "~ b defined", "to a", "to b :x [:y 2]"]],
  ["pons", 'make "x 3\nmake "l [1 [2]]\nmake "w "hi\npons', ['make "x 3', 'make "l [1 [2]]', 'make "w "hi']],
  ["po of variables and property lists", 'make "x [a b]\npprop "p "k "v\npo [[] [x] [p]]', ['make "x [a b]', 'pprop "p "k "v']],
  ["po of an unknown procedure", 'po "nosuch\npo "fd', ["! I don't know how to nosuch", "! fd is a primitive"]],
  ["ern", 'make "x 1\nern "x\nprint namep "x', ["false"]],
  ["contents", 'to a\nend\nmake "x 1\npprop "p "k 2\nshow contents\nerall\nshow contents', ["~ a defined", "[[a] [x] [p]]", "[[] [] []]"]],
  [
    "bury",
    'to a\nend\nto b\nend\nbury "a\nshow contents\nshow buried\nerps\nshow procedures\nunbury "a\nshow procedures',
    ["~ a defined", "~ b defined", "[[b] [] []]", "[[a] [] []]", "[]", "[a]"],
  ],
  ["bury a variable", 'make "x 1\nmake "y 2\nbury [[] [x]]\nerns\nshow (list :x namep "y)', ["[1 false]"]],
  [
    "property lists",
    'pprop "rex "legs 4\npprop "rex "Name "Rex\nshow gprop "rex "legs\nshow gprop "REX "name\nshow plist "rex\nremprop "rex "legs\nshow plist "rex\nshow gprop "rex "tail',
    ["4", "Rex", "[Name Rex legs 4]", "[Name Rex]", "[]"],
  ],
];
suite("workspace", workspace, (n) => `workspace: ${n}`);

// Share links: #logo=<program> loads procedures and runs nothing (console.ts).
{
  const program = 'to sq :x\noutput :x * :x\nend\nprint sq 5 ; 100% & #hash\n';
  const hash = shareHash(program)!;
  check("share: round trip", [hash.startsWith("#logo="), sharedProgram(hash) === program], [true, true]);
  check("share: other fragments", [sharedProgram("#logo") === undefined, sharedProgram("#top") === undefined], [true, true]);
  check("share: unreadable", sharedProgram("#logo=%E0%A4%A"), null);
  check("share: too long", shareHash("x".repeat(MAX_SHARE + 1)), null);
  check("share: hashes that open Logo", [isLogoHash("#logo"), isLogoHash("#logo=fd%2010"), isLogoHash("#logos")], [true, true, false]);
}
check(
  "share: split into definitions and commands",
  splitProgram('to a\nrepeat 2 [\nfd 1]\nend\n\nprint 1\nmake "x [1\n2]\nto b\nend\nshow'),
  { definitions: ["to a", "repeat 2 [\nfd 1]", "end", "to b", "end"], commands: ["print 1", 'make "x [1\n2]', "show"] },
);
{
  /** Loads a program as a share link does: what it printed, and whether anything is running. */
  const shared = (
    program: string,
  ): { vm: Interpreter; events: EventQueue; lines: string[]; running: boolean; commands: readonly string[] } => {
    const { events, vm } = session();
    const { definitions, commands } = splitProgram(program);
    vm.loadDefinitions(definitions);
    const running = vm.running;
    finish(vm);
    return { vm, events, lines: printed(events.drain()), running, commands };
  };
  const s = shared("to sq :x\noutput :x * :x\nend\nprint sq 5");
  check("share: defines, runs nothing", [s.lines, s.running, s.commands], [["~ sq defined"], false, ["print sq 5"]]);
  s.vm.submitLine(s.commands[0]!);
  finish(s.vm);
  check("share: its commands run when asked", printed(s.events.drain()), ["25"]);
  const bad = shared('to fd\nprint "pwned\nend\nto 123\nprint "pwned\nend');
  check("share: a refused TO's lines never run", [bad.lines, bad.running], [["! fd is a primitive", "! to doesn't like 123 as input"], false]);
  const open = shared("to a\nprint 1");
  check("share: an unfinished TO is dropped", [open.lines, open.vm.procedure("a") === undefined, open.vm.prompt], [[], true, "?"]);
}
{
  const { vm } = session();
  for (const line of ["to b :x [:y 2]", "print :x", "end"]) {
    vm.submitLine(line);
    finish(vm);
  }
  check("definition lines", vm.definition(vm.procedure("b")!), ["to b :x [:y 2]", "print :x", "end"]);
}

// TYPE prints a long unfinished line, and so pauses for the screen.
check("type splits a long line", transcript('repeat 5000 [type "a]').map((l) => l.length), [4096, 904]);
{
  const { vm } = session(10);
  vm.submitLine('forever [type "a]');
  check("endless type pauses for the screen", vm.step(performance.now() + 1000), "paused");
  vm.halt();
}

// A primitive that leaves the wrong number of values is caught at once.
{
  PRIMS.set("unbalanced", { min: 0, dflt: 0, max: 0, fn: null, control: () => {} });
  const consoleError = console.error;
  console.error = () => {};
  try {
    check("stack contract is checked", transcript("unbalanced"), ["! Logo hit an internal error (details in the browser console)"]);
  } finally {
    console.error = consoleError;
    PRIMS.delete("unbalanced");
  }
}

// load(): lines echoed as if typed; stops at the first error.
check(
  "load runs a program line by line",
  printed(loaded("to sq :n\noutput :n * :n\nend\nprint sq 3")),
  ["| ? to sq :n", "| > output :n * :n", "| > end", "~ sq defined", "| ? print sq 3", "9"],
);
check("load stops at an error", printed(loaded("nosuch\nprint 1")), ["| ? nosuch", "! I don't know how to nosuch"]);

// Help ------------------------------------------------------------------------

const themeDir = new URL("../../../../", import.meta.url); // from node_modules/.cache/logo-test/test/
const docs = JSON.parse(readFileSync(new URL("assets/logo/help.json", themeDir), "utf8")) as Docs;
{
  const primaries = new Map<Prim, string>();
  for (const [name, prim] of PRIMS) if (!primaries.has(prim)) primaries.set(prim, name);
  const described = docs.topics.flatMap((t) => Object.keys(t.commands));
  const extra = ["to", "end", ".macro"]; // described, though not primitives here
  check("help: every primitive described", [...primaries.values()].filter((n) => !described.includes(n)), []);
  check(
    "help: entries name primitives' primary names",
    described.filter((n) => !extra.includes(n) && ![...primaries.values()].includes(n)),
    [],
  );
  check("help: no entry twice", described.filter((n, i) => described.indexOf(n) !== i), []);
  check(
    "help: summary topics exist",
    SUMMARY_TOPICS.filter((t) => !docs.topics.some((x) => x.name === t)),
    [],
  );
}
const withDocs = (vm: Interpreter): void => {
  vm.docs = docs;
};
check("help on a command", transcript('help "fd', withDocs), [
  "~ forward, fd distance — Moves the turtle forward, drawing a line if the pen is down.",
  '~ (help "turtle lists the others in turtle graphics.)',
]);
check("help on a topic", transcript('help "procedures', withDocs).slice(0, 2), [
  "~ Procedures:",
  "~ to :input ... — Starts defining a procedure: type its lines, then end. [:b 5] is an optional input, [:rest] collects the rest.",
]);
check("help alone prints the summary", transcript("help").length, SUMMARY.length);
check("help then another instruction", transcript('help "fd print 1', withDocs).slice(-1), ["1"]);
check("help on something unknown", transcript('help "nosuch', withDocs), ["~ No help available on nosuch"]);
check(
  "help ignores names every object has",
  ["constructor", "__proto__", "toString"].flatMap((t) => transcript(`help "${t}`, withDocs)),
  ["~ No help available on constructor", "~ No help available on __proto__", "~ No help available on toString"],
);
check("help on your procedure", transcript('to sq :n\nend\nhelp "sq', withDocs), [
  "~ sq defined",
  "~ to sq :n",
  "~ A procedure defined in this session (text outputs its definition).",
]);
check("help without descriptions", transcript('help "fd'), [
  "~ Detailed help isn't available right now. Type help for a summary.",
]);

// Examples: each runs without errors and fits a phone-sized sheet (±145).
{
  const dir = new URL("assets/logo/examples/", themeDir);
  const files = readdirSync(dir).filter((f) => f.endsWith(".logo"));
  check("examples exist", files.length > 0, true);
  for (const file of files) {
    const source = readFileSync(new URL(file, dir), "utf8");
    check(`example ${file} has a title`, /^; [^:\n]+: \S/.test(source), true);
    const events = loaded(source);
    check(`example ${file} runs`, printed(events).filter((l) => l.startsWith("! ")), []);
    const moves = events.filter((e) => e.t === "move" && e.pen);
    let extent = 0;
    for (const m of moves) {
      if (m.t === "move") extent = Math.max(extent, Math.abs(m.x1), Math.abs(m.y1));
    }
    check(`example ${file} draws`, moves.length > 0, true);
    check(`example ${file} fits`, extent <= 145, true);
  }
}

// Graphics: our own cases for what jslogo's Graphics test covers by pixels
// (motion, modes, pen, palette, scrunch, arcs, labels, fills); checked here
// through positions and events, written from the UCBLogo manual.
const graphics: readonly Case[] = [
  ["setx keeps y", "sety 20 setx 30\nshow pos", ["[30 20]"]],
  ["back keeps the heading", "rt 90 bk 50\nshow pos\nprint heading", ["[-50 0]", "90"]],
  ["towards behind", "print towards [-10 0]", ["270"]],
  ["home faces up", "rt 90 fd 10 home\nprint heading", ["0"]],
  ["hide and show", "ht\nprint shownp\nst\nprint shownp", ["false", "true"]],
  ["on the edge is on the screen", "fence\nfd 150\nshow pos", ["[0 150]"]],
  ["a corner is on the screen", "setxy 150 150\nshow pos", ["[150 150]"]],
  ["wrap at the left edge", "setxy -160 0\nshow pos", ["[140 0]"]],
  ["wrap at the bottom", "bk 170\nshow pos", ["[0 130]"]],
  ["a palette colour by number", "setpalette 9 [1 2 3] setpc 9\nprint pc\nshow palette 9", ["9", "[1 2 3]"]],
  ["filled leaves the pen colour", "setpc 2 filled 4 [fd 10]\nprint pc", ["2"]],
  ["filled is a command", "print filled 4 [fd 10]", ["! filled didn't output to print"]],
];
suite("graphics", graphics, (n) => `graphics: ${n}`);
check("scrunched arc is an ellipse", only("arc", "setscrunch 2 1 arc 90 10"), [{ t: "arc", x: 0, y: 0, rx: 20, ry: 10, h: 0, a: 90 }]);
check("scrunched label", only("label", 'setscrunch 2 1 pu setxy 10 10 label "a'), [{ t: "label", x: 20, y: 10, text: "a" }]);
check("scrunched fill", only("fill", "setscrunch 2 1 pu setxy 10 10 fill"), [{ t: "fill", x: 20, y: 10 }]);
check("filled: the polygon visited", only("poly", "filled 4 [repeat 4 [fd 10 rt 90]]"), [
  { t: "poly", color: "#ff0000", pts: [0, 0, 0, 10, 10, 10, 10, 0, 0, 0] },
]);
check("filled: an error fills nothing, and the next starts afresh", only("poly", 'filled 4 [fd 10 fd "x]\nfilled 2 [fd 10 rt 90 fd 10]'), [
  { t: "poly", color: "#00ff00", pts: [0, 10, 0, 20, 10, 20] },
]);
check(
  "svg: filled goes behind earlier lines",
  svgOf("fd 10 filled 4 [rt 90 fd 10 rt 90 fd 10]")[2],
  '<polygon points="0,-10 10,-10 10,0" fill="#ff0000" fill-rule="evenodd"/>',
);
check("svg: filled is exact, so it isn't refused", recorded("filled 4 [fd 10 rt 90 fd 10]").has((e) => e.t === "fill"), false);

// Macros (Phase 5).
const macros: readonly Case[] = [
  [
    ".macro runs its output in place",
    '.macro unless :c :cmds\noutput (list "if quoted not :c :cmds)\nend\nunless 2 > 3 [print "ok]',
    ["~ unless defined", "ok"],
  ],
  [".defmacro", '.defmacro "twice [[c] [output se :c :c]]\ntwice [type "a]', ["aa"]],
  ["a macro's value is the call's", '.defmacro "three [[] [output [3]]]\nprint three + 1', ["4"]],
  [
    "a macro's STOP stops the caller",
    '.defmacro "bail [[] [output [stop]]]\ndefine "f [[] [print 1 bail print 2]]\nf\nprint 3',
    ["1", "3"],
  ],
  [
    "a macro's OUTPUT outputs from the caller",
    '.defmacro "give [[x] [output list "output :x]]\ndefine "f [[] [give 7 print "no]]\nprint f',
    ["7"],
  ],
  ["a macro must output a list", '.defmacro "bad [[] [output 5]]\nbad', ["! Macro returned 5 instead of a list in bad", "! [output 5]"]],
  ["macrop", '.defmacro "m [[] [output []]]\nprint macrop "m\nprint macrop "fd', ["true", "false"]],
  ["po shows .macro", ".macro m\noutput []\nend\npo \"m", ["~ m defined", ".macro m", "output []", "end", ""]],
  [".macro inside a line", 'print 1 .macro "m', ["! .macro can only be used at the top level"]],
  // UCBLogo's MAP takes words and lists only (it's built on FIRSTS and BUTFIRSTS).
  ["map refuses an array", "show map [? * 2] {1 2}", ["! map doesn't like {1 2} as input"]],
];
suite("macros", macros, (n) => `macros: ${n}`);
check("share links define macros", splitProgram(".macro m\noutput []\nend\nm").definitions.length, 3);

// HELP examples (assets/logo/help-examples.txt): one per command, each runs.
{
  const text = readFileSync(new URL("assets/logo/help-examples.txt", themeDir), "utf8");
  const examples = parseExamples(text);
  const described = docs.topics.flatMap((t) => Object.keys(t.commands));
  check("examples: every command has one", described.filter((n) => !examples.has(n)), []);
  check("examples: each is for a command", [...examples.keys()].filter((n) => !described.includes(n)), []);
  check("examples: continued lines join", examples.get("to")?.split("\n").length, 4);
  check("help on a command asks for its example", only("example", 'help "fd'), []); // no descriptions loaded
  {
    const { events, vm } = session();
    vm.docs = docs;
    vm.submitLine('help "fd');
    finish(vm);
    check("help on a command asks for its example (with descriptions)", events.drain().filter((e) => e.t === "example"), [
      { t: "example", name: "forward" },
    ]);
  }
  const endless = new Set(["forever"]);
  for (const [name, example] of examples) {
    const { events, vm } = session();
    vm.docs = docs;
    const errors: string[] = [];
    const collect = (): void => {
      for (const e of events.drain()) if (e.t === "print" && e.kind === "error") errors.push(e.text);
    };
    for (const line of example.split("\n")) {
      vm.submitLine(line);
      const until = performance.now() + 500;
      let r: StepResult;
      do {
        r = vm.step(performance.now() + 20);
        collect();
      } while (r !== "idle" && performance.now() < until);
      if (r !== "idle") {
        check(`example for ${name} finishes`, endless.has(name), true);
        vm.halt();
      }
    }
    collect();
    check(`example for ${name} runs`, errors, []);
  }
}

// Fuzzing the reader, parser and interpreter: random token soup must give
// Logo errors, never an internal error or an exception out of the engine.
// Seeded, so a failure repeats; bounded, so it stays fast.
{
  let seed = 20261221;
  const rand = (n: number): number => {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * n;
  };
  const tokens = [
    "fd", "rt", "print", "show", "type", "[", "]", "[", "]", "(", ")", "{", "}", "{1 2}@0", "1", "-2", "3.5", "1e400", '"a',
    '"', ":x", ":", "+", "-", "*", "/", "=", "<", ">", "repeat", "if", "ifelse", "make", '"x', "sum", "list", "first", "bf",
    "item", "fput", "word", "se", "run", "runresult", "output", "stop", "catch", '"error', "throw", "error", "to", "end",
    ".macro", ".defmacro", "define", "apply", "map", "filter", "foreach", "?", "?1", "#", "?rest", "`", ",", ",@", "|a b|",
    "\\", "~", ";", "for", "while", "case", "cond", "else", "local", "thing", "filled", "fill", "label", "arc", "setpc",
    "setscreensize", "setscrunch", "wrap", "fence", "window", "array", "setitem", "iseq", "form", "parse", "runparse",
    "readword", "po", "erall", "bury", "help", "wait", "f", "g", "true", "false",
  ];
  let crashes = 0;
  let internal = 0;
  const firstFailure: string[] = [];
  for (let s = 0; s < 40; s++) {
    const { events, vm } = session(200);
    vm.submitLine('define "f [[x] [output :x]] define "g [[] [g]]');
    for (let i = 0; i < 60; i++) {
      const line = Array.from({ length: 1 + Math.floor(rand(10)) }, () => tokens[Math.floor(rand(tokens.length))]!).join(" ");
      try {
        vm.submitLine(line);
        const until = performance.now() + 10;
        let r: StepResult;
        do {
          r = vm.step(performance.now() + 5);
          for (const e of events.drain()) {
            if (e.t === "print" && e.text.includes("internal error")) {
              internal++;
              if (firstFailure.length === 0) firstFailure.push(line);
            }
          }
        } while (r !== "idle" && performance.now() < until);
        vm.halt();
        events.drain();
      } catch (e) {
        crashes++;
        if (firstFailure.length === 0) firstFailure.push(`${line} -> ${String(e)}`);
        vm.halt();
      }
    }
  }
  check("fuzz: no exceptions escape the engine", crashes, 0);
  check("fuzz: no internal errors", internal, 0);
  check("fuzz: first failing line", firstFailure, []);
  // Reading what SHOW prints gives the list back.
  const word = (): string => ["a", "b", "xyz", "12", "-3", "1.5", "q?", "#"][Math.floor(rand(8))]!;
  const list = (depth: number): unknown[] =>
    Array.from({ length: Math.floor(rand(4)) }, () => (depth > 0 && rand(1) < 0.3 ? list(depth - 1) : word()));
  let mismatches = 0;
  for (let i = 0; i < 300; i++) {
    const l = list(3);
    // JSON without quotes and commas is how SHOW prints a list of these words.
    const shown = JSON.stringify(l).replace(/"/g, "").replace(/,/g, " ");
    if (JSON.stringify(read(shown)) !== JSON.stringify([l])) mismatches++;
  }
  check("fuzz: read gives back what show prints", mismatches, 0);
}

if (process.env.LOGO_CORPUS) writeFileSync(process.env.LOGO_CORPUS, JSON.stringify(corpus));

console.log(`logo: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
