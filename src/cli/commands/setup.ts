import { loadConfig } from "../../config/load.js";
import { startWizard } from "../../setup/wizard.js";
import { log } from "../../utils/log.js";

export type SetupOptions = {
  configPath?: string;
  focus: "device" | "android" | "ios";
};

export async function runSetup(cwd: string, options: SetupOptions): Promise<number> {
  let config;
  try {
    config = await loadConfig(options.configPath, cwd);
  } catch (err) {
    log.error((err as Error).message);
    return 2;
  }

  let handle;
  try {
    handle = await startWizard({ cwd, config, focus: options.focus });
  } catch (err) {
    log.error((err as Error).message);
    return 2;
  }

  // Keep the process alive until SIGINT/SIGTERM. Both signal handlers do the
  // same cleanup so we don't leave mitmproxy or adb proxy state behind.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.header(`\nReceived ${signal} — shutting down…`);
    await handle.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  // Park forever. We resolve only on signal-driven exit above.
  await new Promise<void>(() => {
    /* never resolves */
  });
  return 0;
}
