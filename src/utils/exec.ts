import { execa, type Options, type ExecaError, type Subprocess } from "execa";

export type RunResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

export class ExecError extends Error {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly command: string;

  constructor(command: string, exitCode: number, stdout: string, stderr: string) {
    super(`Command failed (exit ${exitCode}): ${command}\n${stderr || stdout}`);
    this.name = "ExecError";
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
    this.command = command;
  }
}

export async function run(
  command: string,
  args: string[] = [],
  options: Options = {}
): Promise<RunResult> {
  try {
    const result = await execa(command, args, { reject: true, ...options });
    return {
      stdout: result.stdout?.toString() ?? "",
      stderr: result.stderr?.toString() ?? "",
      exitCode: result.exitCode ?? 0
    };
  } catch (err) {
    const e = err as ExecaError;
    const exit = typeof e.exitCode === "number" ? e.exitCode : 1;
    throw new ExecError(
      `${command} ${args.join(" ")}`.trim(),
      exit,
      String(e.stdout ?? ""),
      String(e.stderr ?? e.message ?? "")
    );
  }
}

export async function tryRun(
  command: string,
  args: string[] = [],
  options: Options = {}
): Promise<RunResult | null> {
  try {
    return await run(command, args, options);
  } catch {
    return null;
  }
}

export function spawnBackground(
  command: string,
  args: string[] = [],
  options: Options = {}
): Subprocess {
  return execa(command, args, { reject: false, ...options });
}

export async function commandExists(command: string): Promise<boolean> {
  const probe = process.platform === "win32" ? "where" : "which";
  const result = await tryRun(probe, [command]);
  return result !== null && result.exitCode === 0;
}
