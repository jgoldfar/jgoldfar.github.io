# The Logo console and UCBLogo: where they differ

The hidden Logo console (press `~`, or open a page with `#logo`) follows
**UCBLogo 6.x** (Berkeley Logo) and its manual: error wording and codes,
the minus-sign rules, precedence, guaranteed tail calls. This is the
complete list of where it doesn't, for developers; ROADMAP.md has the
history behind each entry.

Each entry is one of:

- **Browser**: not possible, or not sensible, in a web page.
- **Deliberate**: a choice we made; the reason is given.
- **Limit**: a bound UCBLogo doesn't have, so a program (or a share link)
  can't freeze the tab.
- **Unconfirmed**: our reading of the manual, not yet checked against
  UCBLogo itself. `make conformance` runs every test case under real
  UCBLogo (report-only in Bitbucket CI); each of these will be confirmed,
  fixed, or moved to another kind once its report has been read.

The first report (December 2026) has been read: the differences it found
were fixed, or are entries here. Each test case that still differs on
purpose is listed in `ACCEPTED` in `test/conformance.ts`, with its reason,
so a report shows only new differences. Keep that list and this page in
step.

## Not available

| What | Kind | Notes |
|---|---|---|
| Files: `openread openwrite load save savel dribble setread setwrite close`... | Browser | No file system. Procedures last until the page closes (no `localStorage` saving: it would need a line in the privacy notice). Share links (`#logo=`) carry a program instead. |
| `savepict loadpict` | Browser | The console's Save button saves the drawing as PNG or SVG. |
| `shell`, `.system`-style access | Browser | |
| Keyboard and mouse input: `readword readlist readchar readchars keyp mousepos buttonp clickpos` | Deliberate | The prompt is the only input; a program can't wait for typing. |
| `pen setpen` | Unconfirmed | Not written: UCBLogo's list format for them is to be confirmed first. |
| `setlabelheight labelsize` | Deliberate | Labels are 13 px in the console's monospace font. |
| `.setfirst .setbf .setitem` | Deliberate | Lists share their storage (BUTFIRST and FPUT are O(1)), so changing one in place would change others; `.setitem` is SETITEM without its cycle check. |
| Several turtles, multiple windows | Browser | One turtle, one sheet. |

## The turtle, pen and screen

| What | Kind | Notes |
|---|---|---|
| The screen is 300 x 300 steps, scaled to fit the sheet | Deliberate | So a program, or its share link, draws the same on a phone and a desktop. UCBLogo's screen is its window. |
| `setscreensize screensize` | Deliberate | Ours: change the screen's size (10 to 100,000 steps) for bigger designs. |
| The pen starts in the site's ink `[13 38 43]`, the paper is `[98 98 96]` | Deliberate | So drawings keep the console's look; `pencolor` and `background` at the start output these lists, not palette numbers. |
| Lines are at least 1.5 px wide on screen | Deliberate | `setpensize 1` stays legible on high-density screens. |
| Labels are upright, and stay 13 px at any scale | Deliberate | |
| `turtlemode penmode` output lowercase words (`wrap`, `paint`) | Unconfirmed | UCBLogo may output uppercase. |
| `penreverse` toggles with canvas `xor` | Browser | Antialiased edges can leave a faint trace; in SVG it draws as paint. |
| `penerase` in SVG draws in the background colour | Browser | On the sheet it clears to the paper. |
| `fill` works on pixels, with a tolerance, and fills behind antialiased edges | Unconfirmed | UCBLogo's fill is by pixels too; its tolerance and edges may differ. It always paints (even in erase or reverse mode), and on the sheet it can reach the sheet's edge, not only the screen's. A drawing with fills saves as PNG only. |
| `filled` fills with the even-odd rule, behind what's already drawn | Unconfirmed | A five-pointed star has a hole in the middle. Exact in SVG. |
| `arc` draws nothing with the pen up | Unconfirmed | |
| Palette entries 16 to 255 are black until set; colours 8 to 15 use our RGB values | Deliberate | UCBLogo's unset entries have colours of its own. |
| Colours come back exactly as set | Deliberate | UCBLogo keeps 16 bits a channel, so `setpc [100 50 0]` comes back as `[99.61 49.61 0]` there. |
| A palette index past 255, an RGB value outside 0 to 100, changing colours 0 to 7, and a scrunch of 0 or less are errors | Deliberate | UCBLogo accepts them without a word. |
| WRAP, WINDOW and FENCE are checked only on our 300 x 300 screen | Unconfirmed | UCBLogo's screen is its window, so `make conformance` skips those cases. Whether switching to WRAP or FENCE moves or refuses a turtle already off the screen is still to be confirmed. |

## The language

| What | Kind | Notes |
|---|---|---|
| TO redefines a procedure without "already defined" | Deliberate | Friendlier at a console, where you retype a procedure to fix it. |
| `map filter find reduce foreach cascade crossmap` and the loops are primitives | Deliberate | So a STOP or OUTPUT inside them leaves *your* procedure (UCBLogo uses library procedures and macros). As a result, `to find ...` says "find is a primitive", and their errors name them: "map doesn't like [c] as input", where UCBLogo's name its library's helpers ("firsts doesn't like [] as input in map1"). The same goes for `while for mditem mdsetitem` and backquote, and for MAP given an array. |
| `arc label pc bg` and the other Phase 3 names are primitives | Deliberate | A procedure of your own by those names is refused. |
| `bitand bitor bitxor bitnot ashift lshift` are 32-bit | Deliberate | UCBLogo uses a C long. |
| `random pick` use their own seeded generator | Deliberate | `rerandom` repeats a sequence, but not UCBLogo's. |
| `po` prints a procedure as PRINT would | Deliberate | Comments and bars aren't kept; UCBLogo keeps the typed text. |
| `help "procedures` shows the topic, not the command | Deliberate | |
| Clearer errors for some mistakes | Deliberate | `print 3 +` is "not enough inputs to +" (UCBLogo: "+ doesn't like [] as input"); `(3 4)` is "too much inside ()'s" (UCBLogo: "I don't know how to 3"); `sqrt -1` is an error (UCBLogo prints `-nan`); `?` and `#` outside a template are errors (UCBLogo: "? doesn't like 1 as input", and -1); `show run []` and `show if "false [1]` are "run didn't output to show" (UCBLogo: "Macro returned [] instead of a list"). |
| A procedure redefined in the middle of a line takes its new inputs at once | Deliberate | UCBLogo goes on with the inputs it counted when it first read the line. When a caller's line is read again after a redefinition and leaves a value over, we say which procedure it was in ("You don't say what to do with 5 in g"); UCBLogo doesn't. |
| TO or .MACRO inside a line is refused before the line runs | Deliberate | UCBLogo runs the line up to them first. |
| TYPE's output ends when the typed line does | Deliberate | The console's next prompt starts a line. In UCBLogo `type 1` then `type 2` print `12`. |
| PO and PONS write `make` and `pprop`, variables in the order made | Deliberate | UCBLogo writes `Make` and `Pprop`, in its hash table's order. |
| `fd50` is "I don't know how to fd50" | Unconfirmed | UCBLogo printed no error in two conformance runs; the "fd50 probe" case asks whether it moved the turtle. |
| TEST's result lasts from one top-level line to the next | Unconfirmed | Under `make conformance` UCBLogo's doesn't outlive the CATCH each line runs in, so only the "on one line" case is compared; at UCBLogo's own prompt it may last. |
| `.macro`: "Macro returned nothing instead of a list" | Unconfirmed | The wording when a macro outputs nothing. |
| `{}` literals in a procedure are shared between runs | Unconfirmed | As in UCBLogo, we believe. |
| Lists built by primitives lose bar and backslash marks | Unconfirmed | So a word like `"\|(a)\|` built with WORD is split again when run. |
| AND and OR don't short-circuit, and refuse lists | Unconfirmed | UCBLogo 6 may run list inputs left to right, stopping early. |
| COUNT, FIRST and ITEM count UTF-16 units; REVERSE counts code points | Unconfirmed | To pick one (code points, so an emoji is one character). |
| RUNPARSE writes unary minus as the word `minus` | Deliberate | UCBLogo writes `[print -:x]` as `[print 0 -- :x]`, a form of its own. |
| `"abc~` then a new line `def` reads as `abcdef`; also after a comment | Unconfirmed | From the jslogo corpus. |
| `{a b} @ 0` with spaces | Unconfirmed | From the jslogo corpus. |
| `modulo 7 -4` is -1 (sign of the divisor) | Unconfirmed | jslogo gives -3. |
| A list as the condition of IF and IFELSE is refused | Unconfirmed | |
| Infix errors name the operator (`+ doesn't like`), not the primitive | Unconfirmed | Also `1 / 0`. |
| FOR control lists with a several-word expression | Unconfirmed | |
| Backslashes inside lists (`[a\;b]`) are kept | Unconfirmed | |
| `mdarray [1 2 0]`, MAP of `"to` or `"while` | Unconfirmed | Left out of the jslogo cases until checked. |

## Limits

| What | Notes |
|---|---|
| Building more than 1,000,000 items at once (`iseq rseq array form`'s width, `mdarray`) is an error | So `iseq 1 1e9` can't freeze the page before Stop works. `iseq` also needs safe integers. |
| Recursion deeper than 100,000 frames is "Stack overflow" | Tail calls don't count: they run in constant space. |
| A WRAP move crossing the edge more than 1,000 times jumps to its end | So `rt 1 fd 1e9` finishes at once; UCBLogo would draw every crossing. |
| FILLED remembers up to 100,000 points | Later moves still draw but don't shape the fill. |
| A share link holds up to 16,000 encoded characters | |
| TYPE without PRINT flushes past 4,096 characters | So an endless TYPE loop still pauses for the screen. |
| Strings too long or lists nested too deep become "out of space" | The browser's own limits, as a Logo error `catch "error` can catch. |
