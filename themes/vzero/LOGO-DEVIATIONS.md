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
| `setpensize [w h]` uses only the width | Browser | A canvas pen is round. |
| Labels are upright, and stay 13 px at any scale | Deliberate | |
| `turtlemode penmode` output lowercase words (`wrap`, `paint`) | Unconfirmed | UCBLogo may output uppercase. |
| `penreverse` toggles with canvas `xor` | Browser | Antialiased edges can leave a faint trace; in SVG it draws as paint. |
| `penerase` in SVG draws in the background colour | Browser | On the sheet it clears to the paper. |
| `fill` works on pixels, with a tolerance, and fills behind antialiased edges | Unconfirmed | UCBLogo's fill is by pixels too; its tolerance and edges may differ. It always paints (even in erase or reverse mode), and on the sheet it can reach the sheet's edge, not only the screen's. A drawing with fills saves as PNG only. |
| `filled` fills with the even-odd rule, behind what's already drawn | Unconfirmed | A five-pointed star has a hole in the middle. Exact in SVG. |
| `arc` draws nothing with the pen up | Unconfirmed | |
| Palette entries 16 to 255 are black until set; colours 8 to 15 use our RGB values; RGB values outside 0 to 100 are refused | Unconfirmed | UCBLogo may clamp instead. |

## The language

| What | Kind | Notes |
|---|---|---|
| TO redefines a procedure without "already defined" | Deliberate | Friendlier at a console, where you retype a procedure to fix it. |
| `map filter find reduce foreach cascade crossmap` and the loops are primitives | Deliberate | So a STOP or OUTPUT inside them leaves *your* procedure (UCBLogo uses library procedures and macros). As a result, `to find ...` says "find is a primitive". |
| `arc label pc bg` and the other Phase 3 names are primitives | Deliberate | A procedure of your own by those names is refused. |
| `bitand bitor bitxor bitnot ashift lshift` are 32-bit | Deliberate | UCBLogo uses a C long. |
| `random pick` use their own seeded generator | Deliberate | `rerandom` repeats a sequence, but not UCBLogo's. |
| `po` prints a procedure as PRINT would | Deliberate | Comments and bars aren't kept; UCBLogo keeps the typed text. |
| `help "procedures` shows the topic, not the command | Deliberate | |
| `.macro`: "Macro returned nothing instead of a list" | Unconfirmed | The wording when a macro outputs nothing. |
| The message in ERROR's list is a word | Unconfirmed | UCBLogo may give a list. |
| "too many inputs to" for APPLY | Unconfirmed | |
| `{}` literals in a procedure are shared between runs | Unconfirmed | As in UCBLogo, we believe. |
| Lists built by primitives lose bar and backslash marks | Unconfirmed | So a word like `"\|(a)\|` built with WORD is split again when run. |
| AND and OR don't short-circuit, and refuse lists | Unconfirmed | UCBLogo 6 may run list inputs left to right, stopping early. |
| COUNT, FIRST and ITEM count UTF-16 units; REVERSE counts code points | Unconfirmed | To pick one (code points, so an emoji is one character). |
| RUNPARSE writes unary minus as a word | Unconfirmed | UCBLogo writes `[print -:x]` as `[print minus :x]`. |
| `"abc~` then a new line `def` reads as `abcdef`; also after a comment | Unconfirmed | From the jslogo corpus. |
| `{a b} @ 0` with spaces | Unconfirmed | From the jslogo corpus. |
| `modulo 7 -4` is -1 (sign of the divisor) | Unconfirmed | jslogo gives -3. |
| A list as the condition of IF and IFELSE is refused | Unconfirmed | |
| Infix errors name the operator (`+ doesn't like`), not the primitive | Unconfirmed | Also `1 / 0`. |
| FOR control lists with a several-word expression | Unconfirmed | |
| Backslashes inside lists (`[a\;b]`) are kept | Unconfirmed | |
| `mdarray [1 2 0]`, MAP of `"to` or `"while` | Unconfirmed | Left out of the jslogo cases until checked. |
| MAP refuses an array: "map doesn't like {1 2} as input" | Unconfirmed | UCBLogo's MAP takes words and lists only; its error may come from inside its library and be worded differently. |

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
