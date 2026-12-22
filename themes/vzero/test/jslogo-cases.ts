// Logo conformance cases adapted from jslogo's tests.js
// (https://github.com/inexorabletash/jslogo), which carries this notice:
//
// Copyright (C) 2011 Joshua Bell
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
// Changed for this project (2026-12-19): cases rewritten as transcripts for
// test/logo.test.ts (one line typed at a time; "! " marks an error, "~ "
// information); expected results follow UCBLogo 6.x, not jslogo, where they
// differ, and errors use UCBLogo's wording; cases for jslogo extensions
// (0/1 as booleans, `%`, `^`, short-circuit AND/OR, one-line TO, ...), for
// primitives not implemented yet, and for behaviour still to confirm
// against UCBLogo were left out (themes/vzero/ROADMAP.md lists both).

export const jslogoCases: readonly (readonly [string, string, readonly string[]])[] = [
  // Parser: comments and escapes
  ["comment after a word", 'show "abc;comment', ["abc"]],
  ["comment after a space", 'show "abc ; comment', ["abc"]],
  ["escaped semicolon", 'show "abc\\;comment', ["abc;comment"]],
  ["escaped backslash", 'show "abc\\\\def', ["abc\\def"]],
  ["escaped space", 'show "a\\ b', ["a b"]],
  ["escaped bracket", "show count [\\]]", ["1"]],
  ["empty lists and arrays", "show count [[][]]\nshow count [[]{}[]]", ["2", "3"]],
  ["escaped brackets make one word", "show count [\\[\\]\\{\\}\\[\\]]", ["1"]],
  ["escaped brackets as words", "show count [ \\[ \\] \\{ \\} \\[ \\]]", ["6"]],
  ["blank list", "show count [   ]", ["0"]],
  ["escaped spaces", "show count [ \\  ]\nshow count [ \\ \\  ]\nshow count [ \\  \\  ]", ["1", "1", "2"]],
  ["comment inside a list", "show count [ abc;com ment\ndef  ]", ["2"]],
  ["list members stay words", "show [ 1 -2 3 ]\nshow [ 1-2 3 ]\nshow [ 1 2 [ 3 ] 4 *5 ]", ["[1 -2 3]", "[1-2 3]", "[1 2 [3] 4 *5]"]],

  // Parser: unary minus
  ["minus at the start", "show - 4 + 10", ["! not enough inputs to show"]],
  ["minus after an operator", "show 10 + - 4", ["6"]],
  ["minus in parentheses", "show (-4)", ["-4"]],
  ["-4 after a complete instruction", 'make "t 10 -4\nshow :t', ["! You don't say what to do with -4", "10"]],
  ["infix minus forms", 'make "t 10 - 4\nshow :t\nmake "t 10-4\nshow :t\nmake "t 10- 4\nshow :t', ["6", "6", "6"]],
  ["minus before a number starts an input", "show sum 10 -4", ["6"]],
  ["spaced minus subtracts", "show sum 10 - 4", ["! not enough inputs to sum"]],
  ["negatives in parentheses", "show sum 10 (-4)\nshow sum 10 ( -4 )\nshow sum 10 ( - 4 )\nshow sum 10 (- 4)", ["6", "6", "6", "6"]],

  // Parser: case, numbers, arrays
  ["names ignore case", 'MAKE "t 1\nshow :t\nMaKe "T 3\nshow :t\nmake "t 4\nshow :T', ["1", "3", "4"]],
  ["procedure names ignore case", "to FOO\noutput 7\nend\nshow foo\nshow Foo", ["~ FOO defined", "7", "7"]],
  ["decimals without a leading zero", "type .2 + .3", ["0.5"]],
  ["exponents", "show 1e2\nshow 1e+2\nshow 1e-2", ["100", "100", "0.01"]],
  [
    "array origins",
    "show count { a b c }@123\nshow item 2 { 1 2 3 }@2\nshow item 4 { 1 2 3 }@2\nshow item -1 { 1 2 3 }@-1\nshow item 0 { 1 2 3 }@-1",
    ["3", "1", "3", "1", "2"],
  ],
  [
    "nested lists and arrays",
    "show count [ a b [ c d e ] f ]\nshow count { a b { c d e } f }\nshow count { a b [ c d e ] f }\nshow count [ a b { c d e } f ]",
    ["4", "4", "4", "4"],
  ],
  ["stray closers", "show ]\nshow }\nshow )", ["! unexpected ']'", "! unexpected '}'", "! unexpected ')'"]],

  // Data: constructors
  ["word", 'show word "hello "world\nshow (word "a "b "c)\nshow (word)', ["helloworld", "abc", ""]],
  ["list", "show list 1 2\nshow (list 1 2 3)", ["[1 2]", "[1 2 3]"]],
  ["array of empty lists", "show array 2", ["{[] []}"]],
  ["array filled by repeat", 'make "a (array 5 0)\nrepeat 5 [setitem repcount-1 :a repcount*repcount]\nshow :a', ["{1 4 9 16 25}"]],
  ["array and list conversions", "show (listtoarray [1 2 3] 0)\nshow arraytolist {1 2 3}@0", ["{1 2 3}", "[1 2 3]"]],
  ["sentence", "show (sentence 1)\nshow sentence [a b] [c d]\nshow sentence 1 [2 3]", ["[1]", "[a b c d]", "[1 2 3]"]],
  ["fput and lput on lists", "show fput 0 (list 1 2 3)\nshow lput 0 (list 1 2 3)", ["[0 1 2 3]", "[1 2 3 0]"]],
  ["fput and lput on words", 'show fput "x "abc\nshow lput "x "abc', ["xabc", "abcx"]],
  ["fput on a word needs one letter", 'show fput "xy "abc', ["! fput doesn't like abc as input"]],
  ["gensym is new each time", "show gensym <> gensym", ["true"]],

  // Data: selectors
  [
    "selectors",
    'show first (list 1 2 3)\nshow firsts [[1 2 3] ["a "b "c]]\nshow butfirsts [[1 2 3] ["a "b "c]]\nshow butfirsts [123 abc]',
    ["1", '[1 "a]', '[[2 3] ["b "c]]', "[23 bc]"],
  ],
  ["selectors on numbers", "show first 123\nshow last 123\nshow butfirst 123\nshow butlast 123", ["1", "3", "23", "12"]],
  [
    "item bounds",
    'show item 0 [a b c]\nshow item 4 [a b c]\nshow item 3 "abc\nshow item 3 456\nshow item 3 {a b c}@0',
    ["! item doesn't like 0 as input", "! item doesn't like 4 as input", "c", "6", "! item doesn't like 3 as input"],
  ],
  ["setitem with an origin", 'make "a {a b c}@0\nsetitem 2 :a "q\nshow :a', ["{a b q}"]],
  ["setitem on a word", 'setitem 1 "x 123', ["! setitem doesn't like x as input"]],
  ["setitem out of range", "setitem 3 { 1 2 } 0", ["! setitem doesn't like 3 as input"]],
  [
    "remove and remdup",
    'show remove "d [a b c]\nshow remove "b "abc\nshow remdup [a b c a b c]\nshow remdup "abcabc',
    ["[a b c]", "ac", "[a b c]", "abc"],
  ],
  ["quoted list", "show quoted [a b c]", ["[a b c]"]],

  // Data: mutators
  [
    "push and pop",
    'make "s []\nrepeat 5 [push "s repcount]\nshow :s\nshow (list pop "s pop "s pop "s)\nshow :s',
    ["[5 4 3 2 1]", "[5 4 3]", "[2 1]"],
  ],
  [
    "queue and dequeue",
    'make "q []\nrepeat 5 [queue "q repcount]\nshow :q\nshow (list dequeue "q dequeue "q)\nshow :q',
    ["[1 2 3 4 5]", "[1 2]", "[3 4 5]"],
  ],
  [
    "arrays are shared, lists aren't",
    'make "a {1}\nmake "b :a\nsetitem 1 :a 2\nshow item 1 :b\nmake "l [a b c]\nmake "m :l\nignore pop "l\nshow :m',
    ["2", "[a b c]"],
  ],

  // Data: predicates and queries
  [
    "type predicates",
    'show (list wordp "a wordp 1 wordp [1] wordp {1})\nshow (list listp "a listp [1] listp {1})\nshow (list arrayp [1] arrayp {1})\nshow (list numberp "a numberp 1 numberp [1])',
    ["[true true false false]", "[false true false]", "[false true]", "[false true false]"],
  ],
  ["equality", "show (list 3 = 3 3 = 4 3 <> 4 [] = [] [] <> [1])", ["[true false true true true]"]],
  [
    "equality of words and lists",
    'show (list "a = "a "a = "b [1 2] = [1 2] [1 2] = [1 3] equalp "a 1 equalp 1 [1])',
    ["[true false true false false false]"],
  ],
  ["equalp across number forms", 'show (list equalp "1 1 equalp "1.0 1 equalp 1 "1.0)', ["[true true true]"]],
  ["emptyp", 'show (list emptyp [] emptyp [1] emptyp " emptyp "a emptyp {})', ["[true false true false false]"]],
  ["beforep", 'show (list beforep "a "b beforep "b "b beforep "c "b)', ["[true false false]"]],
  ["memberp", 'show (list memberp "e [a b c] memberp ["b] [["a] ["b] ["c]])', ["[false true]"]],
  ["substringp", 'show (list substringp "a "abc substringp "z "abc)', ["[true false]"]],
  ["count", 'show (list count [] count {1 2}@0 count " count "ab)', ["[0 2 0 2]"]],
  [
    "member",
    'show member "a "banana\nshow member "z "banana\nshow member 3 [1 2 3 1 2 3]\nshow member 4 [1 2 3 1 2 3]',
    ["anana", "", "[3 1 2 3]", "[]"],
  ],
  ["case conversion", 'show lowercase "ABcd\nshow uppercase "ABcd', ["abcd", "ABCD"]],
  ["parse", 'show parse "1+\\(2\\ *\\ 3\\)', ["[1+(2 * 3)]"]],

  // Arithmetic
  ["arithmetic", 'show (list "3 + "2 1 + 4 - 2 1 * 4 / 2 (quotient 2))', ["[5 3 2 0.5]"]],
  ["minus takes an expression", "show minus 3 + 4\nshow - 3 + 4", ["-7", "! not enough inputs to show"]],
  ["remainder signs", "show (list remainder 7 4 remainder 7 -4 remainder -7 4 remainder -7 -4)", ["[3 3 -3 -3]"]],
  ["int and round", "show (list int 3.5 int -3.5 round 2.4 round 2.6 round -2.4 round -2.6)", ["[3 -3 2 3 -2 -3]"]],
  ["powers and logarithms", "show (list sqrt 9 power 3 2 log10 100 exp 2 ln 9)", ["[3 9 2 7.38905609893065 2.19722457733622]"]],
  ["trigonometry", "show (list arctan 1 2 * (arctan 0 1) sin 30 cos 60)", ["[45 180 0.5 0.5]"]],
  ["sequences", "show iseq 3 7\nshow iseq 7 3\nshow rseq 3 5 9", ["[3 4 5 6 7]", "[7 6 5 4 3]", "[3 3.25 3.5 3.75 4 4.25 4.5 4.75 5]"]],
  ["comparisons", 'show (list 3 > 2 3 > 3 3 >= 3 3 < 3 3 <= 3 "3 < "22)', ["[true false true false true true]"]],
  [
    "form rounds and pads",
    "type form 123.456 10 0\ntype form 123.456 10 1\ntype form 123.456 10 2\ntype form 123.456 10 3\ntype form 123.456 10 4\ntype form 123.456 10 6\ntype form 123.456 10 7",
    ["       123", "     123.5", "    123.46", "   123.456", "  123.4560", "123.456000", "123.4560000"],
  ],
  ["and and or ignore case", 'show and "TRUE "true\nshow or "FALSE "false', ["true", "false"]],

  // Control
  [
    "run",
    'make "c 0\nrun []\nshow :c\nrun [make "c 5]\nshow :c\nshow run "1\nshow run 1\nshow run [1]',
    ["0", "5", "1", "1", "1"],
  ],
  ["run with no output", "show run []", ["! run didn't output to show"]],
  ["runresult", 'show runresult [make "x 1]\nshow runresult "1+2\nshow runresult 1', ["[]", "[3]", "[1]"]],
  [
    "stop inside forever",
    'make "c 0\nto foo\nforever [make "c :c + repcount if repcount = 4 [stop]]\nend\nfoo\nshow :c',
    ["~ foo defined", "10"],
  ],
  ["if without output", 'show if "false ["a]', ["! if didn't output to show"]],
  ["three-input if outputs", '(show (if "true ["a] ["b]) (if "false ["a] ["b]))', ["a b"]],
  ["ifelse outputs a word", 'show ifelse "true ["a] ["b]', ["a"]],
  ["output from if", 'to foo :c\nif :c [output "a]\noutput "b\nend\nshow foo "true\nshow foo "false', ["~ foo defined", "a", "b"]],
  ["iftrue outputs", 'test 2 > 1\nshow iftrue ["a]\ntest 1 > 2\nshow iffalse ["a]', ["a", "a"]],
  ["iftrue without test in a procedure", 'to x\niftrue ["a]\nend\nx', ["~ x defined", "! iftrue without TEST in x", '! [iftrue ["a]]']],
  ["throw leaves the catch", 'catch "x [show "a throw "x show "c]\nshow "b', ["a", "b"]],
  ["throw a value", 'show catch "x [show "a (throw "x "z) show "b]', ["a", "z"]],
  ["throw to a missing tag", 'catch "x [throw "q]', ["! Can't find catch tag for q"]],

  // Control: loops
  ["for step from an expression", 'make "x 0\nfor [r 10 0 -2-2] [make "x :x + :r]\nshow :x', ["18"]],
  [
    "for edge cases",
    'make "x 0\nfor [r 10 10] [make "x :x + :r]\nfor [r 10 10 -1] [make "x :x + :r]\nfor [r 10 20 -1] [make "x :x + :r]\nfor [r 20 10 1] [make "x :x + :r]\nshow :x',
    ["20"],
  ],
  [
    "for with list expressions",
    'make "x 0\nfor [i [sum 2 -1] 10 2] [make "x :x + :i]\nfor [i 1 10 [sum 3 -1]] [make "x :x + :i]\nshow :x',
    ["50"],
  ],
  ["for nested in repeat", 'make "x 0\nrepeat 3 [for [i 1 4] [make "x :x + 1]]\nshow :x', ["12"]],
  ["for evaluates its step before binding", 'make "i 5\nmake "x 0\nfor [i 0 100 :i] [make "x :x + :i]\nshow :x', ["1050"]],
  ["for step with no value", "for [j 0 10 :j] []", ["! j has no value"]],
  [
    "while, until, do.while, do.until",
    'make "x 0\nwhile [:x < 10] [make "x :x + 1]\nshow :x\nmake "x 0\nuntil [:x>10] [make "x :x+1]\nshow :x\nmake "x 0\ndo.while [make "x :x + 1] [:x < 10]\nshow :x\nmake "x 0\ndo.until [make "x :x + 1] [:x > 10]\nshow :x',
    ["10", "11", "10", "11"],
  ],

  // Control: choices
  [
    "case in a procedure",
    'to vowelp :letter\noutput case :letter [[[a e i o u] "true] [else "false]]\nend\nshow (list vowelp "a vowelp "b)',
    ["~ vowelp defined", "[true false]"],
  ],
  ["case outputs expressions", "show case 1 [[[1] 1+1] [else 2+2]]\nshow case 2 [[[1] 1+1] [else 2+2]]", ["2", "4"]],
  [
    // jslogo's EVENP uses BITAND, not implemented yet; REMAINDER does the same.
    "cond in a recursive procedure",
    "to evenp :n\noutput 0 = remainder :n 2\nend\nto evens :numbers\noutput cond [[[emptyp :numbers] []] [[evenp first :numbers] fput first :numbers evens butfirst :numbers] [else evens butfirst :numbers]]\nend\nshow evens [1 2 3 4 5 6]",
    ["~ evenp defined", "~ evens defined", "[2 4 6]"],
  ],
  ["cond", 'show cond [[[2<3] "yep] [else "nope]]\nshow cond [[[2>3] 1+1] [else 2+2]]', ["yep", "4"]],

  // Templates
  [
    "apply forms",
    'show apply "word ["a "b "c]\nshow apply [? * ?] [3 4]\nshow apply [?2] [3 4]\nshow apply [[x y] [output :x * :y]] [3 4]',
    ['"a"b"c', "9", "4", "12"],
  ],
  [
    "invoke forms",
    'show invoke "word "a\nshow (invoke "word)\nshow (invoke [?2] 3 4)\nshow (invoke [[x y] :x * :y] 3 4)',
    ["a", "", "4", "12"],
  ],
  [
    "a program that prints itself",
    'invoke [[x] print (list "invoke :x :x)] [[x] print (list "invoke :x :x)]',
    ['invoke [[x] print (list "invoke :x :x)] [[x] print (list "invoke :x :x)]'],
  ],

  // Phase 5 primitives (cases restored with them, 2026-12-20). Changed:
  // ?REST procedures take the input FOREACH/FILTER/FIND give them, and
  // FOREACH's doesn't output (UCBLogo rejects both; jslogo doesn't).
  ["mdarray", "show mdarray [2 2]\nshow mdarray [2 2 2]\nshow (mdarray [2 2] 0)", ["{{[] []} {[] []}}", "{{{[] []} {[] []}} {{[] []} {[] []}}}", "{{[] []} {[] []}}"]],
  ["mditem", "show mditem [1 1] mdarray [1 1]\nshow mditem [0 0] (mdarray [1 1] 0)\nshow mditem [1] mdarray [1 1]", ["[]", "[]", "{[]}"]],
  ["mditem out of bounds", "show mditem [0 1] mdarray [1 1]\nshow mditem [1 2] mdarray [1 1]", ["! mditem doesn't like [0 1] as input", "! mditem doesn't like [1 2] as input"]],
  ["mdsetitem", 'make "a mdarray [2 2]\nmdsetitem [1 1] :a 1\nmdsetitem [1 2] :a 2\nmdsetitem [2 1] :a 3\nmdsetitem [2 2] :a 4\nshow :a', ["{{1 2} {3 4}}"]],
  ["mdsetitem changes the array itself", 'make "a mdarray [1 1]\nmake "b :a\nmdsetitem [1 1] :a 2\nshow mditem [1 1] :b', ["2"]],
  ["mdsetitem refuses a circular array", 'make "a mdarray [1 1]\nmdsetitem [1 1] :a :a', ["! mdsetitem doesn't like {{[]}} as input"]],
  ["mdsetitem needs arrays", 'mdsetitem [1 1] "x 0\nmdsetitem [1 1] {"x} 0', ["! mdsetitem doesn't like x as input", '! mdsetitem doesn\'t like "x as input']],
  ["parse and runparse of a word", 'show parse "1+\\(2\\ *\\ 3\\)\nshow runparse "1+\\(2\\ *\\ 3\\)', ["[1+(2 * 3)]", "[1 + ( 2 * 3 )]"]],
  [
    "radian trigonometry",
    "show radarctan 1\nshow 2*(radarctan 0 1)\nshow radsin 0.5235987755982988\nshow radcos 1.0471975511965976",
    ["0.785398163397448", "3.14159265358979", "0.5", "0.5"],
  ],
  [
    "rerandom",
    'rerandom\nmake "x random 100\nrerandom\nmake "y random 100\nshow :x - :y\n(rerandom 123)\nmake "x random 100\n(rerandom 123)\nmake "y random 100\nshow :x - :y',
    ["0", "0"],
  ],
  [
    "bitand bitor bitxor",
    "show bitand 1 2\nshow bitand 7 2\nshow (bitand 7 11 15)\nshow bitor 1 2\nshow bitor 7 2\nshow (bitor 1 2 4)\nshow bitxor 1 2\nshow bitxor 7 2\nshow (bitxor 1 2 7)",
    ["0", "2", "3", "3", "7", "7", "3", "5", "4"],
  ],
  ["bitnot", "show bitnot 0\nshow bitnot -1\nshow bitand (bitnot 123) 123", ["-1", "0", "0"]],
  [
    "ashift and lshift",
    "show ashift 1 2\nshow ashift 8 -2\nshow lshift 1 2\nshow lshift 8 -2\nshow ashift -1024 -1\nshow ashift -1 -1\nshow lshift -1 -1",
    ["4", "2", "4", "2", "-512", "-1", "2147483647"],
  ],
  [".maybeoutput", 'to foo\n.maybeoutput 5\nend\nshow foo\nto bar\n.maybeoutput make "c 0\nend\nbar', ["~ foo defined", "5", "~ bar defined"]],
  ["backquote", "show `[foo baz ,[bf [a b c]] garply ,@[bf [a b c]]]", ["[foo baz [b c] garply b c]"]],
  ["backquote makes quoted words and variables", 'make "n "x\nshow `[",:n]\nshow `[:,:n]', ['["x]', "[:x]"]],
  ["backquote of a word", 'make "foo "BAR\nshow ` [ ,:foo ]\nshow ` [ , :foo ]\nshow ` [ ,[:foo] ]', ["[BAR]", "[BAR]", "[BAR]"]],
  [
    "backquote of a list",
    'make "foo [1 2 3]\nshow ` [ ,:foo ]\nshow ` [ , :foo ]\nshow ` [ ,@:foo ]\nshow ` [ ,@ :foo ]',
    ["[[1 2 3]]", "[[1 2 3]]", "[1 2 3]", "[1 2 3]"],
  ],
  [
    "foreach a procedure or a template",
    'make "x 0\nto addx :a\nmake "x :x+:a\nend\nforeach [ 1 2 3 4 5 ] "addx\nshow :x\nforeach [ 1 2 3 4 5 ] [addx ?]\nshow :x',
    ["~ addx defined", "15", "30"],
  ],
  ["foreach with ? and #", 'make "x (word)\nforeach [ a b c ] [ make "x (word :x ? # ", ) ]\nshow :x', ["a1,b2,c3,"]],
  [
    "foreach with named-slot templates",
    'make "x 0\nforeach [ 1 2 3 4 5 ] [[n] make "x :x + :n]\nforeach [ 1 2 3 4 5 ] [[n] [make "x :x + :n]]\nshow :x',
    ["30"],
  ],
  ["foreach and ?rest", 'make "s []\nto note :v\nqueue "s ?rest\nend\nforeach [31 32 33 34] "note\nshow :s', ["~ note defined", "[[32 33 34] [33 34] [34] []]"]],
  ["map a procedure", 'to double :x\noutput :x * 2\nend\nshow map "double [ 1 2 3 ]\nshow map [double ?] [ 1 2 3 ]', ["~ double defined", "[2 4 6]", "[2 4 6]"]],
  [
    "map templates",
    "show map [? * ?] [2 3 4 5]\nshow map [[x] [output :x * :x]] [2 3 4 5]\nshow map [? * #] [2 3 4 5]\nshow map [[x] :x * #] [2 3 4 5]\nshow map [[x] [output :x * #]] [2 3 4 5]",
    ["[4 9 16 25]", "[4 9 16 25]", "[2 6 12 20]", "[2 6 12 20]", "[2 6 12 20]"],
  ],
  ["# in a procedure map calls", 'to foo :a\noutput (word :a #)\nend\nshow map "foo [ 7 8 9 ]', ["~ foo defined", "[71 82 93]"]],
  ["map and ?rest", "show map [?rest] [1 2 3 4]\nshow (map [?rest] [5 6] [7 8])", ["[[2 3 4] [3 4] [4] []]", "[[6] []]"]],
  [
    "map several lists",
    'show (map "sum [1 2 3] [40 50 60] [700 800 900])\nshow (map "item [2 1 2 3] [john paul george ringo])',
    ["[741 852 963]", "[o p e n]"],
  ],
  [
    "map.se",
    'show map.se [? * #] [2 3 4 5]\nshow map.se [?rest] [1 2 3 4]\nshow (map.se [?rest] [5 6] [7 8])\nshow (map.se "sum [1 2 3] [40 50 60] [700 800 900])',
    ["[2 6 12 20]", "[2 3 4 3 4 4]", "[6]", "[741 852 963]"],
  ],
  [
    "filter",
    'show filter "numberp [ 1 "a 2 "b ]\nshow filter [numberp ?] [ 1 "a 2 "b ]\nshow filter [(modulo # 2) <> 0] [ a b c d e f ]',
    ["[1 2]", "[1 2]", "[a c e]"],
  ],
  [
    "filter and ?rest",
    'make "s []\nto note :v\nqueue "s ?rest\noutput "true\nend\nignore filter "note [11 12 13 14]\nshow :s',
    ["~ note defined", "[[12 13 14] [13 14] [14] []]"],
  ],
  [
    "find",
    'show find "numberp (list "a "b "c 4 "e "f )\nshow find "numberp (list "a "b "c "d "e "f )\nshow find [? > 5] [2 4 6 8]\nshow find [# = 3] [2 4 6 8]\nshow find [[x] :x > 5] [2 4 6 8]\nshow find [[x] [output :x > 5]] [2 4 6 8]',
    ["4", "[]", "6", "6", "6", "6"],
  ],
  ["find with # in a procedure", 'to third :x\noutput # = 3\nend\nshow find "third [2 4 6 8]', ["~ third defined", "6"]],
  [
    "find and ?rest",
    'make "s []\nto note :v\nqueue "s ?rest\noutput "false\nend\nignore find "note [21 22 23 24]\nshow :s',
    ["~ note defined", "[[22 23 24] [23 24] [24] []]"],
  ],
  [
    "reduce",
    'show reduce "sum [ 1 2 3 4 ]\nshow (reduce [?1] [ 1 2 3 4 ])\nshow (reduce [?2] [ 1 2 3 4 ])\nshow (reduce [?1 * ?2] [ 1 2 3 4 ])\nshow (reduce [?1 - ?2] [ 1 2 3 4 ])\nshow reduce [[x y] :x + :y] [ 1 2 3 4 ]\nshow reduce [[x y] [output :x + :y]] [ 1 2 3 4 ]',
    ["10", "1", "4", "24", "-2", "10", "10"],
  ],
  [
    "crossmap",
    'show (crossmap "word [a b c] [1 2 3 4])\nshow (crossmap "word [a b] [1 2])\nshow crossmap "word [[a b] [1 2]]\nshow crossmap [?1 * ?2 * ?3] [[2 3] [4 5] [6 7]]\nshow crossmap [[x y z] :x * :y * :z] [[2 3] [4 5] [6 7]]',
    ["[a1 a2 a3 a4 b1 b2 b3 b4 c1 c2 c3 c4]", "[a1 a2 b1 b2]", "[a1 a2 b1 b2]", "[48 56 60 70 72 84 90 105]", "[48 56 60 70 72 84 90 105]"],
  ],
  [
    "a quine",
    'invoke [[x] print (list "invoke :x :x)] [[x] print (list "invoke :x :x)]',
    ['invoke [[x] print (list "invoke :x :x)] [[x] print (list "invoke :x :x)]'],
  ],
  [
    "template errors",
    '(map "show {})\n(map "sum [1 2] [1])\nmap "nosuch [ 1 2 ]\nforeach [ 1 2 ] "nosuch\nfilter "nosuch [ 1 2 ]\nfind "nosuch [ 1 2 ]\nreduce "nosuch [ 1 2 ]',
    [
      "! map doesn't like {} as input",
      "! map doesn't like [1] as input",
      "! I don't know how to nosuch",
      "! I don't know how to nosuch",
      "! I don't know how to nosuch",
      "! I don't know how to nosuch",
      "! I don't know how to nosuch",
    ],
  ],

  // Error messages, in UCBLogo's words
  ["no output", "to foo\nend\nshow foo", ["~ foo defined", "! foo didn't output to show"]],
  ["mismatched closers", "show [1 2 }\nshow {1 2 ]", ["! unexpected '}'", "! unexpected ']'"]],
  ["unbound variable", "show :nosuchvar", ["! nosuchvar has no value"]],
  ["unbound variable in an expression", 'make "x :i + 1', ["! i has no value"]],
  ["unclosed parentheses", "show ( 1 + 2\nshow ( 1 + 2 3\nshow (list 1 2 3", ["! too many ('s", "! too many inputs to +", "! too many ('s"]],
  ["bad inputs", "show (minus [])\nmake [] 123", ["! minus doesn't like [] as input", "! make doesn't like [] as input"]],
  ["no space after a procedure name", "fd50", ["! I don't know how to fd50"]],
  ["bad procedure names", "to 123\nto +", ["! to doesn't like 123 as input", "! to doesn't like + as input"]],
  ["primitives can't be redefined", 'to fd :x\ndefine "fd [[x] [bk :x]]', ["! fd is a primitive", "! fd is a primitive"]],
  ["text of an unknown procedure", 'show text "nosuchproc', ["! I don't know how to nosuchproc"]],
  [
    "unused values",
    "0\n1 + 2\nto foo\noutput 123\nend\nfoo",
    ["! You don't say what to do with 0", "! You don't say what to do with 3", "~ foo defined", "! You don't say what to do with 123"],
  ],
  ["extra input", "fd 100 50 rt 90", ["! You don't say what to do with 50"]],
  [
    "setpos and towards need a pair",
    "setpos []\nsetpos [1 2 3]\nshow towards []",
    ["! setpos doesn't like [] as input", "! setpos doesn't like [1 2 3] as input", "! towards doesn't like [] as input"],
  ],

  // Regressions
  ["make with a procedure's output", 'to foo\noutput 123\nend\nmake "v foo\nshow :v', ["~ foo defined", "123"]],
  ["input names ignore case", "to foo :BAR\noutput :BAR\nend\nshow foo 1", ["~ foo defined", "1"]],
  [
    "infix after a procedure in parentheses",
    "to f\noutput 1\nend\nshow (f + 1)\nshow (xcor + 1) * 2\nshow (sum 1 2) + (product 2 3 4)",
    ["~ f defined", "2", "2", "27"],
  ],
];
