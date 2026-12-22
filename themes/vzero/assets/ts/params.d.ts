/**
 * Values passed from templates to the bundles through js.Build's `params`
 * option (layouts/_partials/enhance.html). One declaration serves both
 * bundles; each only receives its own.
 */
declare module "@params" {
  /** Enhancements bundle: the lazily loaded Logo console; absent if its assets are missing. */
  export const logo:
    | {
        readonly js?: string;
        readonly jssri?: string;
        readonly css?: string;
        readonly csssri?: string;
      }
    | undefined;
  /** Console bundle: help descriptions and example programs (library.ts). */
  export const library:
    | {
        readonly url?: string;
        readonly sri?: string;
      }
    | undefined;
  /** Console bundle: an example per command (assets/logo/help-examples.txt), fetched on the first HELP on a command. */
  export const more:
    | {
        readonly url?: string;
        readonly sri?: string;
      }
    | undefined;
}
