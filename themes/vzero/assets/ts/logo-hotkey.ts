/**
 * Opens the hidden Logo console (assets/ts/logo/, ROADMAP.md) with the "~"
 * key (the key left of "1"; "`" too, and layouts where it's a dead key), or
 * when the URL fragment is #logo, which also works on touch screens, or a
 * share link, #logo=<program> (the console loads it, without running it).
 *
 * This is all that ships on every page. The console's script and stylesheet
 * load on first use, verified with the SRI hashes Hugo passes in through
 * @params, after which the two talk through document events:
 *   logo:ready   the console has loaded (it then opens itself);
 *   logo:toggle  / logo:open   sent here, handled by the console.
 *
 * The key is ignored while typing in a form field or the console's own
 * prompt, with Ctrl/Alt/Meta (AltGr is allowed: some layouts need it for
 * "~"), and when the visitor has turned the shortcut off (prefs.ts).
 */
import * as params from "@params";
import { hotkeyEnabled, isLogoHash } from "./logo/prefs.ts";

type State = "idle" | "loading" | "ready";

function editable(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement ||
    (t instanceof HTMLElement && t.isContentEditable)
  );
}

function isConsoleKey(e: KeyboardEvent): boolean {
  if (e.metaKey || ((e.ctrlKey || e.altKey) && !e.getModifierState("AltGraph"))) return false;
  return e.key === "~" || e.key === "`" || (e.code === "Backquote" && e.key === "Dead");
}

export function initLogoHotkey(): void {
  const src = params.logo;
  if (!src?.js || !src.jssri || !src.css || !src.csssri) return;
  const js = src.js;
  const jsIntegrity = src.jssri;
  const css = src.css;
  const cssIntegrity = src.csssri;
  let state: State = "idle";

  document.addEventListener("logo:ready", () => {
    state = "ready";
  });

  const load = (): void => {
    state = "loading";
    const added: HTMLElement[] = [];
    const fail = (): void => {
      for (const el of added) el.remove();
      state = "idle";
    };
    const script = (): void => {
      const s = document.createElement("script");
      s.type = "module";
      s.src = js;
      s.integrity = jsIntegrity;
      s.addEventListener("error", fail);
      added.push(s);
      document.head.append(s);
    };
    // Stylesheet first, so the console never appears unstyled.
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = css;
    l.integrity = cssIntegrity;
    l.addEventListener("load", script);
    l.addEventListener("error", fail);
    added.push(l);
    document.head.append(l);
  };

  const request = (event: "logo:toggle" | "logo:open"): void => {
    if (state === "ready") document.dispatchEvent(new Event(event));
    else if (state === "idle") load();
  };

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.repeat || !isConsoleKey(e) || editable(e.target)) return;
    if (!hotkeyEnabled()) return;
    e.preventDefault();
    request("logo:toggle");
  });

  const fromHash = (): void => {
    if (isLogoHash(location.hash)) request("logo:open");
  };
  window.addEventListener("hashchange", fromHash);
  fromHash();
}
