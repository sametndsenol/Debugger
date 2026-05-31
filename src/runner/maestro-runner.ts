import { execa } from "execa";
import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { AppRunner, FlowResult } from "./app-runner.js";

export type MaestroOptions = {
  binary: string;
  extraArgs: string[];
  logFile: string;
  envOverrides?: Record<string, string>;
};

export class MaestroRunner implements AppRunner {
  constructor(private readonly opts: MaestroOptions) {}

  async run(flowPath: string): Promise<FlowResult> {
    await mkdir(dirname(this.opts.logFile), { recursive: true });
    const start = Date.now();
    const args = ["test", flowPath, ...this.opts.extraArgs];

    const result = await execa(this.opts.binary, args, {
      reject: false,
      env: { ...process.env, ...(this.opts.envOverrides ?? {}) }
    });

    const combined =
      (result.stdout?.toString() ?? "") +
      (result.stderr ? `\n--- stderr ---\n${result.stderr.toString()}` : "");
    await writeFile(this.opts.logFile, combined, "utf8");

    const exitCode = typeof result.exitCode === "number" ? result.exitCode : 1;
    return {
      status: exitCode === 0 ? "passed" : "failed",
      durationMs: Date.now() - start,
      exitCode,
      log: combined
    };
  }
}
