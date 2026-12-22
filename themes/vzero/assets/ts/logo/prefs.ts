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
const SHARE_PREFIX = `${LOGO_HASH}=`;
/** The longest program a share link carries, in characters (encoded). */
export const MAX_SHARE = 16_000;

/** #logo, or a share link #logo=<program>: both open the console. */
export function isLogoHash(hash: string): boolean {
  return hash === LOGO_HASH || hash.startsWith(SHARE_PREFIX);
}

/**
 * A share link's program: undefined if the fragment isn't one, null if
 * it is but can't be read (bad percent-encoding, too long).
 */
export function sharedProgram(hash: string): string | null | undefined {
  if (!hash.startsWith(SHARE_PREFIX)) return undefined;
  const encoded = hash.slice(SHARE_PREFIX.length);
  if (encoded.length > MAX_SHARE) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/** The fragment for a share link, or null if the program is too long for one. */
export function shareHash(program: string): string | null {
  const encoded = encodeURIComponent(program);
  return encoded.length > MAX_SHARE ? null : SHARE_PREFIX + encoded;
}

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
