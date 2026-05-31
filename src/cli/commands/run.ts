import { runAnalyticsTest } from "../../orchestrator/run-test.js";
import { log } from "../../utils/log.js";

export type RunCommandOptions = {
  platform: "android" | "ios";
  app?: string;
  flow: string;
  expect: string;
  config?: string;
};

export async function runRun(cwd: string, options: RunCommandOptions): Promise<number> {
  try {
    const outcome = await runAnalyticsTest({
      platform: options.platform,
      ...(options.app ? { appPath: options.app } : {}),
      flowPath: options.flow,
      expectPath: options.expect,
      ...(options.config ? { configPath: options.config } : {}),
      cwd
    });
    return outcome.status === "passed" ? 0 : 1;
  } catch (err) {
    log.error((err as Error).message);
    return 2;
  }
}
