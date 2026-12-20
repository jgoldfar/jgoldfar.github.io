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
import type { Docs } from "./help.ts";
import { Interpreter } from "./interpreter.ts";
import { hotkeyEnabled, LOGO_HASH, setHotkeyEnabled } from "./prefs.ts";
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
  private readonly paper = el("canvas", "logo-console__paper");
  private readonly queue = new EventQueue();
  private readonly interp: Interpreter;
  private readonly sheet: Sheet;
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly history: string[] = [];
  private historyIndex = 0;
  private lines: [string, PrintKind][] = [];
  private raf = 0;
  private greeted = false;
  private libraryRequested = false;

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

    bar.append(title, hint, pref, this.examplesButton, this.examplesMenu, this.stopButton, close);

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
      instant: () => this.reducedMotion.matches,
    });
    this.idle();
  }

  open(): void {
    if (this.dialog.open) return;
    this.dialog.showModal();
    this.input.focus();
    if (!this.greeted) this.greet();
    this.loadLibrary();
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
    if (location.hash === LOGO_HASH) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }

  private submit(text: string): void {
    if (this.interp.running) return;
    this.input.value = "";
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

  private showExamples(examples: readonly Example[]): void {
    if (examples.length === 0) return;
    const items = examples.map((ex) => {
      // "Tree: every branch grows..." is the button "Tree" and its description.
      const [name = ex.title, about = ""] = ex.title.split(/:\s*/, 2);
      const b = el("button", "logo-console__example");
      b.type = "button";
      b.append(el("span", "logo-console__example-name", name), el("span", "logo-console__example-about", about));
      b.addEventListener("click", () => this.runExample(ex.source));
      return b;
    });
    this.examplesMenu.replaceChildren(...items);
    this.examplesButton.hidden = false;
  }

  /** Runs an example as if typed, line by line, so its procedures stay defined. */
  private runExample(source: string): void {
    this.examplesMenu.hidePopover();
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
    for (const [text, kind] of lines) {
      frag.append(el("div", `logo-console__line logo-console__line--${kind}`, text));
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
