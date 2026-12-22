/**
 * The Logo console: a modal <dialog> that drops down from the top, with
 * the drawing sheet beside (or above) a transcript and prompt. Entry point
 * of the lazily loaded bundle (layouts/_partials/enhance.html); the hotkey
 * script (assets/ts/logo-hotkey.ts) loads it on first use.
 *
 * One requestAnimationFrame loop drives everything while busy: run the
 * interpreter for a time slice, animate the sheet, append any printed
 * lines. Nothing runs while idle or closed; closing stops a running
 * program but keeps the drawing and defined procedures.
 *
 * Accessibility: native modal dialog (focus kept inside, Esc closes, focus
 * returns to where it was); the transcript is a log region, so screen
 * readers announce output; the canvas has a text description, updated
 * when a program finishes; reduced motion draws instantly.
 */
import * as params from "@params";
import { EventQueue, type PrintKind } from "./events.ts";
import { parseExamples, type Docs } from "./help.ts";
import { Interpreter } from "./interpreter.ts";
import { hotkeyEnabled, isLogoHash, setHotkeyEnabled, sharedProgram, shareHash } from "./prefs.ts";
import { incomplete, lineHead, splitProgram } from "./reader.ts";
import { Sheet } from "./sheet.ts";

const EXAMPLE = "repeat 36 [rt 10 repeat 4 [fd 60 rt 90]]";
/** Interpreter time per animation frame, in ms. */
const SLICE_MS = 6;
/** Events the interpreter may run ahead of the screen. */
const MAX_QUEUE = 2000;
const MAX_TRANSCRIPT = 1000;

interface Example {
  readonly title: string;
  readonly source: string;
}

/** assets/logo/help.json and assets/logo/examples/, as enhance.html combines them. */
interface Library {
  readonly help: Docs;
  readonly examples: readonly Example[];
}

function isLibrary(v: unknown): v is Library {
  const l = v as Partial<Library> | null;
  return !!l && Array.isArray(l.help?.topics) && Array.isArray(l.examples);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

class LogoConsole {
  private readonly dialog = el("dialog", "logo-console");
  private readonly transcript = el("div", "logo-console__transcript");
  private readonly ps = el("span", "logo-console__ps", "?");
  private readonly input = el("input", "logo-console__input");
  private readonly stopButton = el("button", "logo-console__button", "Stop");
  private readonly examplesButton = el("button", "logo-console__button logo-console__examples", "Examples");
  private readonly examplesMenu = el("div", "logo-console__menu");
  private readonly shareButton = el("button", "logo-console__button", "Share");
  private readonly saveButton = el("button", "logo-console__button logo-console__save", "Save");
  private readonly saveMenu = el("div", "logo-console__menu logo-console__menu--save");
  private readonly paper = el("canvas", "logo-console__paper");
  private readonly queue = new EventQueue();
  private readonly interp: Interpreter;
  private readonly sheet: Sheet;
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly history: string[] = [];
  private historyIndex = 0;
  /** Transcript lines waiting to be shown: text, or an element (an example's placeholder). */
  private lines: ([string, PrintKind] | HTMLElement)[] = [];
  /** help-examples.txt, fetched the first time HELP shows an example. */
  private examples: Promise<Map<string, string>> | null = null;
  private raf = 0;
  private greeted = false;
  private libraryRequested = false;
  /** The share link last opened, so it loads once (not again on every open). */
  private linkOpened = "";
  /** The last top-level commands run, for Share: a typed line or an example's. */
  private lastCommands = "";

  constructor() {
    this.interp = new Interpreter({
      events: this.queue,
      maxQueue: MAX_QUEUE,
      // Not mid-step: closing halts the interpreter.
      bye: () => queueMicrotask(() => this.close()),
    });

    const title = el("h2", "logo-console__title", "Logo");
    title.id = "logo-console-title";
    const hint = el("p", "logo-console__hint", "Type help for commands. Esc closes.");

    const pref = el("label", "logo-console__pref");
    const box = el("input");
    box.type = "checkbox";
    box.checked = hotkeyEnabled();
    box.addEventListener("change", () => setHotkeyEnabled(box.checked));
    pref.append(box, " Open with ", el("kbd", "", "~"));

    this.stopButton.type = "button";
    this.stopButton.disabled = true;
    this.stopButton.addEventListener("click", () => this.halt(true));

    const close = el("button", "logo-console__button logo-console__close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close Logo");
    close.addEventListener("click", () => this.close());

    const bar = el("div", "logo-console__bar");
    // Shown once the examples have loaded (loadLibrary).
    this.examplesButton.type = "button";
    this.examplesButton.hidden = true;
    this.examplesMenu.id = "logo-console-examples";
    this.examplesMenu.popover = "auto";
    this.examplesMenu.setAttribute("aria-label", "Examples");
    this.examplesButton.popoverTargetElement = this.examplesMenu;

    this.shareButton.type = "button";
    this.shareButton.title = "Copy a link that loads your procedures and last command";
    this.shareButton.addEventListener("click", () => this.share());

    this.saveButton.type = "button";
    this.saveMenu.id = "logo-console-save";
    this.saveMenu.popover = "auto";
    this.saveMenu.setAttribute("aria-label", "Save the drawing");
    this.saveButton.popoverTargetElement = this.saveMenu;
    this.saveMenu.append(
      this.menuItem("PNG image", "A picture of the screen, for sharing", () => this.savePNG()),
      this.menuItem("SVG drawing", "Lines that stay sharp at any size", () => this.saveSVG()),
    );

    bar.append(title, hint, pref, this.examplesButton, this.examplesMenu, this.shareButton, this.saveButton, this.saveMenu, this.stopButton, close);

    const sprite = el("canvas", "logo-console__sprite");
    sprite.setAttribute("aria-hidden", "true");
    this.paper.setAttribute("role", "img");
    const sheetBox = el("div", "logo-console__sheet");
    sheetBox.append(this.paper, sprite);

    this.transcript.setAttribute("role", "log");
    this.transcript.setAttribute("aria-label", "Logo output");
    this.transcript.tabIndex = 0; // scrollable region, reachable by keyboard

    this.input.id = "logo-console-input";
    this.input.autocomplete = "off";
    this.input.spellcheck = false;
    this.input.autocapitalize = "off";
    this.input.enterKeyHint = "send";
    this.input.autofocus = true;
    this.input.setAttribute("aria-label", "Logo command");
    this.ps.setAttribute("aria-hidden", "true"); // "?", ">" or "~": visual only
    const form = el("form", "logo-console__prompt");
    form.append(this.ps, this.input);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit(this.input.value);
    });
    this.input.addEventListener("keydown", (e) => this.onKey(e));

    const side = el("div", "logo-console__side");
    side.append(this.transcript, form);
    const body = el("div", "logo-console__body");
    body.append(sheetBox, side);

    this.dialog.setAttribute("aria-labelledby", title.id);
    this.dialog.append(bar, body);
    this.dialog.addEventListener("close", () => this.onClosed());
    document.body.append(this.dialog);

    this.sheet = new Sheet(this.paper, sprite, this.queue, {
      onPrint: (text, kind) => this.lines.push([text, kind]),
      onExample: (name) => this.helpExample(name),
      instant: () => this.reducedMotion.matches,
    });
    this.idle();
  }

  open(): void {
    if (!this.dialog.open) {
      this.dialog.showModal();
      this.input.focus();
      if (!this.greeted) this.greet();
      this.loadLibrary();
    }
    this.openLink();
  }

  /**
   * A share link (#logo=<program>): defines its procedures and lists the
   * rest with a Run button. Nothing runs until the visitor presses it.
   */
  private openLink(): void {
    const program = sharedProgram(location.hash);
    if (program === undefined || location.hash === this.linkOpened) return;
    this.linkOpened = location.hash;
    this.halt(false);
    if (program === null) {
      this.append("This link's program couldn't be read.", "error");
      this.flushTranscript();
      return;
    }
    const { definitions, commands } = splitProgram(program);
    this.append("Opened a shared program.", "info");
    this.interp.loadDefinitions(definitions);
    this.sheet.flush(); // "... defined" lines, before the listing below
    if (commands.length > 0) {
      this.append(commands.length === 1 ? "It runs this line:" : "It runs these lines:", "info");
      for (const c of commands) for (const l of c.split("\n")) this.append(l, "echo");
      this.lastCommands = commands.join("\n");
    }
    this.flushTranscript();
    this.idle();
    if (commands.length === 0) return;
    const line = el("div", "logo-console__line logo-console__line--info");
    const run = el("button", "logo-console__try", "Run it");
    run.type = "button";
    run.addEventListener("click", () => {
      if (this.interp.running) return;
      run.disabled = true;
      this.runProgram(commands.join("\n"));
    });
    line.append(run);
    this.transcript.append(line);
    this.transcript.scrollTop = this.transcript.scrollHeight;
  }

  /** Share: a link to this page that loads the visitor's procedures and last command. */
  private share(): void {
    const parts = this.interp
      .procedures()
      .filter((p) => !this.interp.buried.procs.has(p.name.toLowerCase()))
      .map((p) => this.interp.definition(p).join("\n"));
    if (this.lastCommands !== "") parts.push(this.lastCommands);
    const say = (text: string, kind: PrintKind = "info"): void => {
      this.append(text, kind);
      this.flushTranscript();
    };
    if (parts.length === 0) {
      say("Nothing to share yet: define a procedure or run a command first.");
      return;
    }
    const hash = shareHash(parts.join("\n"));
    if (hash === null) {
      say("This program is too long to share as a link.", "error");
      return;
    }
    const url = `${location.origin}${location.pathname}${location.search}${hash}`;
    const copied = navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject(new Error("no clipboard"));
    copied.then(
      () => say(`Link copied: ${url}`),
      () => say(`Copy this link: ${url}`),
    );
  }

  /** A button in a popover menu: a name, a line about it, and what it does (the menu closes first). */
  private menuItem(name: string, about: string, action: () => void): HTMLButtonElement {
    const b = el("button", "logo-console__example");
    b.type = "button";
    b.append(el("span", "logo-console__example-name", name), el("span", "logo-console__example-about", about));
    b.addEventListener("click", () => {
      b.parentElement?.hidePopover();
      action();
    });
    return b;
  }

  /** Save: the screen as a file, without the turtle or the graph paper. */
  private savePNG(): void {
    this.sheet.flush();
    this.sheet.png().then(
      (blob) => (blob ? this.download(blob, "logo-drawing.png") : this.say("The drawing couldn't be saved.", "error")),
      () => this.say("The drawing couldn't be saved.", "error"),
    );
  }

  private saveSVG(): void {
    this.sheet.flush();
    const svg = this.sheet.svg();
    if (svg === "fills") this.say("Fills are pixels, so this drawing saves as a PNG image only.", "error");
    else if (svg === "too big") this.say("This drawing is too big to save as SVG; a PNG image still works.", "error");
    else this.download(new Blob([svg], { type: "image/svg+xml" }), "logo-drawing.svg");
  }

  private download(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = el("a");
    a.href = url;
    a.download = name;
    this.dialog.append(a); // inside the modal, so the click isn't blocked
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    this.say(`Saved ${name}.`);
  }

  private say(text: string, kind: PrintKind = "info"): void {
    this.append(text, kind);
    this.flushTranscript();
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }

  toggle(): void {
    if (this.dialog.open) this.close();
    else this.open();
  }

  private greet(): void {
    this.greeted = true;
    this.append("Welcome to Logo. Type help for a list of commands.", "info");
    this.flushTranscript();
    const line = el("div", "logo-console__line logo-console__line--info", "Try: ");
    const tryIt = el("button", "logo-console__try", EXAMPLE);
    tryIt.type = "button";
    tryIt.addEventListener("click", () => {
      this.input.value = EXAMPLE;
      this.input.focus();
    });
    line.append(tryIt);
    this.transcript.append(line);
  }

  private onClosed(): void {
    this.halt(false);
    this.linkOpened = "";
    if (isLogoHash(location.hash)) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }

  private submit(text: string): void {
    if (this.interp.running) return;
    this.input.value = "";
    // A whole command typed at the top level is what Share offers to run.
    if (this.interp.prompt === "?" && text.trim() !== "" && !incomplete(text) && !["to", ".macro"].includes(lineHead(text)?.head ?? "")) {
      this.lastCommands = text;
    }
    this.append(`${this.interp.prompt} ${text}`, "echo");
    if (text.trim() !== "" && this.history[this.history.length - 1] !== text) this.history.push(text);
    this.historyIndex = this.history.length;
    this.interp.submitLine(text);
    this.started();
  }

  /** After input: show any output, and lock the prompt while a program runs. */
  private started(): void {
    this.flushTranscript();
    if (this.interp.running) {
      this.input.readOnly = true;
      this.stopButton.disabled = false;
      this.examplesButton.disabled = true;
      this.shareButton.disabled = true;
      this.saveButton.disabled = true;
      this.ps.textContent = "";
    }
    this.kick();
  }

  /**
   * Fetches help descriptions and examples once, the first time the console
   * opens, verified like the script (SRI). Until then HELP says it's loading;
   * if it fails, HELP gives the summary only and there are no examples.
   */
  private loadLibrary(): void {
    if (this.libraryRequested) return;
    this.libraryRequested = true;
    const src = params.library;
    if (!src?.url || !src.sri) return;
    this.interp.docs = "loading";
    fetch(src.url, { integrity: src.sri })
      .then((r) => (r.ok ? r.json() : null))
      .then((lib: unknown) => {
        if (!isLibrary(lib)) throw new Error("Logo library: unexpected data");
        this.interp.docs = lib.help;
        this.showExamples(lib.examples);
      })
      .catch((e: unknown) => {
        console.warn(e);
        this.interp.docs = "unavailable";
      });
  }

  /**
   * HELP on a command: a placeholder in the transcript, in order with the
   * lines around it, filled with the command's example once
   * help-examples.txt has loaded (fetched, with SRI, the first time it's
   * needed). A one-line example gets a Try button that puts it at the
   * prompt. If there's no example, or the file can't be had, the
   * placeholder goes.
   */
  private helpExample(name: string): void {
    const src = params.more;
    if (!src?.url || !src.sri) return;
    const line = el("div", "logo-console__line logo-console__line--info");
    this.lines.push(line);
    this.examples ??= fetch(src.url, { integrity: src.sri })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`Logo examples: ${r.status}`))))
      .then(parseExamples);
    this.examples.then(
      (all) => {
        const example = all.get(name);
        if (example === undefined) {
          line.remove();
          return;
        }
        if (example.includes("\n")) {
          line.append("Example:");
          for (const l of example.split("\n")) line.append(el("div", "logo-console__example-code", l));
        } else {
          const tryIt = el("button", "logo-console__try", example);
          tryIt.type = "button";
          tryIt.title = "Put this at the prompt";
          tryIt.addEventListener("click", () => {
            this.input.value = example;
            this.input.focus();
          });
          line.append("Example: ", tryIt);
        }
      },
      (e: unknown) => {
        console.warn(e);
        this.examples = null; // try again next time
        line.remove();
      },
    );
  }

  private showExamples(examples: readonly Example[]): void {
    if (examples.length === 0) return;
    const items = examples.map((ex) => {
      // "Tree: every branch grows..." is the button "Tree" and its description.
      const [name = ex.title, about = ""] = ex.title.split(/:\s*/, 2);
      return this.menuItem(name, about, () => {
        this.lastCommands = splitProgram(ex.source).commands.join("\n");
        this.runProgram(ex.source);
      });
    });
    this.examplesMenu.replaceChildren(...items);
    this.examplesButton.hidden = false;
  }

  /** Runs an example or shared program as if typed, line by line, so its procedures stay defined. */
  private runProgram(source: string): void {
    if (this.interp.running) return;
    this.interp.halt(); // an unfinished TO or continued line
    this.input.value = "";
    this.interp.load(source);
    this.started();
    this.input.focus();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "ArrowUp" && this.historyIndex > 0) {
      this.historyIndex--;
    } else if (e.key === "ArrowDown" && this.historyIndex < this.history.length) {
      this.historyIndex++;
    } else {
      return;
    }
    e.preventDefault();
    this.input.value = this.history[this.historyIndex] ?? "";
  }

  private kick(): void {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (this.interp.running) this.interp.step(performance.now() + SLICE_MS);
    this.sheet.tick(now);
    this.flushTranscript();
    if (this.interp.running || this.sheet.busy) this.kick();
    else this.idle();
  };

  /** Stop: abandon the program, show what it already drew. */
  private halt(announce: boolean): void {
    const wasRunning = this.interp.running || this.queue.size > 0;
    this.interp.halt();
    this.sheet.flush();
    if (announce && wasRunning) this.append("Stopped.", "info");
    this.flushTranscript();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.idle();
  }

  private idle(): void {
    const stopHadFocus = document.activeElement === this.stopButton;
    this.input.readOnly = false;
    this.stopButton.disabled = true;
    this.examplesButton.disabled = false;
    this.shareButton.disabled = false;
    this.saveButton.disabled = false;
    this.ps.textContent = this.interp.prompt;
    this.paper.setAttribute("aria-label", this.sheet.describe());
    if (this.dialog.open && (stopHadFocus || document.activeElement === document.body)) this.input.focus();
  }

  private append(text: string, kind: PrintKind): void {
    this.lines.push([text, kind]);
  }

  private flushTranscript(): void {
    if (this.lines.length === 0) return;
    const lines = this.lines.length > MAX_TRANSCRIPT ? this.lines.slice(-MAX_TRANSCRIPT) : this.lines;
    this.lines = [];
    const frag = document.createDocumentFragment();
    for (const l of lines) {
      frag.append(l instanceof HTMLElement ? l : el("div", `logo-console__line logo-console__line--${l[1]}`, l[0]));
    }
    this.transcript.append(frag);
    for (let extra = this.transcript.childElementCount - MAX_TRANSCRIPT; extra > 0; extra--) {
      this.transcript.firstElementChild!.remove();
    }
    this.transcript.scrollTop = this.transcript.scrollHeight;
  }
}

const logo = new LogoConsole();
document.addEventListener("logo:toggle", () => logo.toggle());
document.addEventListener("logo:open", () => logo.open());
document.dispatchEvent(new Event("logo:ready"));
logo.open();
