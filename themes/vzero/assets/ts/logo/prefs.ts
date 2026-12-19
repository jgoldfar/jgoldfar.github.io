/**
 * Shared by the hotkey listener (every page) and the console (lazy bundle).
 *
 * WCAG 2.1.4 requires that a single-character shortcut can be turned off:
 * the console's "Open with ~" checkbox stores "off" in localStorage (only
 * when turned off; content/about/privacy.md mentions it). If storage is
 * blocked the shortcut simply stays on; #logo still opens the console.
 */
export const LOGO_HASH = "#logo";
const KEY = "logo-hotkey";

export function hotkeyEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHotkeyEnabled(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {
    // Storage blocked: nothing to remember the choice in.
  }
}
