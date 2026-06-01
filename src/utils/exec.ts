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

/** PIDs of processes listening on a TCP port. Cross-platform (win/mac/linux). */
async function pidsListeningOnPort(port: number): Promise<number[]> {
  const pids = new Set<number>();
  if (process.platform === "win32") {
    // netstat rows: "  TCP    0.0.0.0:2000    0.0.0.0:0    LISTENING    24664"
    const res = await tryRun("netstat", ["-ano", "-p", "tcp"]);
    if (!res) return [];
    for (const line of res.stdout.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || cols[0] !== "TCP" || cols[3] !== "LISTENING") continue;
      const local = cols[1]!;
      const localPort = Number(local.slice(local.lastIndexOf(":") + 1));
      const pid = Number(cols[4]);
      if (localPort === port && Number.isInteger(pid) && pid > 0) pids.add(pid);
    }
  } else {
    // lsof prints one listening PID per line.
    const res = await tryRun("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"]);
    if (!res) return [];
    for (const tok of res.stdout.split(/\s+/)) {
      const pid = Number(tok);
      if (Number.isInteger(pid) && pid > 0) pids.add(pid);
    }
  }
  return [...pids];
}

/** Image/command name for a PID, lowercased. Empty string if unknown. */
async function processImageName(pid: number): Promise<string> {
  if (process.platform === "win32") {
    const res = await tryRun("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
    // First CSV field is the image name, e.g. "mitmdump.exe".
    return res?.stdout?.split(",")[0]?.replace(/"/g, "").trim().toLowerCase() ?? "";
  }
  const res = await tryRun("ps", ["-p", String(pid), "-o", "comm="]);
  return res?.stdout?.trim().toLowerCase() ?? "";
}

/** Force-kill a PID (with its child tree on Windows). Returns true on success. */
async function forceKill(pid: number): Promise<boolean> {
  if (process.platform === "win32") {
    return (await tryRun("taskkill", ["/F", "/T", "/PID", String(pid)])) !== null;
  }
  try {
    process.kill(pid, "SIGKILL");
    return true;
  } catch {
    return false;
  }
}

/**
 * Kill processes holding a TCP port. By default only kills ones whose image
 * name matches `onlyImage` (so we never nuke an unrelated service that happens
 * to share the port). Used to clear an orphaned mitmdump left behind by a
 * force-quit/crash, which would otherwise block the next proxy start with
 * "address already in use". Returns the PIDs actually killed.
 */
export async function killProcessOnPort(port: number, onlyImage = "mitmdump"): Promise<number[]> {
  const killed: number[] = [];
  for (const pid of await pidsListeningOnPort(port)) {
    if (pid === process.pid) continue;
    if (onlyImage) {
      const img = await processImageName(pid);
      if (!img.includes(onlyImage)) continue;
    }
    if (await forceKill(pid)) killed.push(pid);
  }
  return killed;
}
