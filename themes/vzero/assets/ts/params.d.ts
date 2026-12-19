/**
 * Values passed from templates to the enhancements bundle through js.Build's
 * `params` option (layouts/_partials/enhance.html).
 */
declare module "@params" {
  /** The lazily loaded Logo console; absent if its assets are missing. */
  export const logo:
    | {
        readonly js?: string;
        readonly jssri?: string;
        readonly css?: string;
        readonly csssri?: string;
      }
    | undefined;
}
