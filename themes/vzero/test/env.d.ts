/** The few Node APIs the tests use, declared here to avoid @types/node. */
declare const process: {
  exitCode: number | undefined;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
};

declare module "node:fs" {
  export function readFileSync(path: URL | string, encoding: "utf8"): string;
  export function readdirSync(path: URL): string[];
  export function writeFileSync(path: URL | string, data: string): void;
  export function mkdtempSync(prefix: string): string;
  export function mkdirSync(path: string, options: { readonly recursive: true }): void;
}

declare module "node:child_process" {
  export function spawnSync(
    command: string,
    args: readonly string[],
    options: {
      readonly cwd?: string;
      readonly input?: string;
      readonly encoding: "utf8";
      readonly timeout?: number;
      readonly killSignal?: "SIGTERM" | "SIGKILL";
      readonly maxBuffer?: number;
    },
  ): { readonly status: number | null; readonly stdout: string; readonly stderr: string; readonly error?: Error };
}
