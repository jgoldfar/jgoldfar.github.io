/** The few Node APIs the tests use, declared here to avoid @types/node. */
declare const process: { exitCode: number | undefined; readonly argv: readonly string[] };

declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
  export function readdirSync(path: URL): string[];
}
