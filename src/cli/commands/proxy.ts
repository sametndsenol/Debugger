import { resolve, join } from "node:path";
import { loadConfig } from "../../config/load.js";
import { ProxyManager } from "../../setup/proxy-manager.js";
import { ensureDir } from "../../utils/fs.js";
import { ensureCaCert, inspectCaCert } from "../../setup/ca-cert.js";
import { pickPrimaryLanIp } from "../../setup/lan-ip.js";
import { commandExists } from "../../utils/exec.js";
import { AndroidDeviceManager } from "../../device/android-device-manager.js";
import { log } from "../../utils/log.js";

export type ProxyStartOptions = {
  configPath?: string;
};

export async function runProxyStart(cwd: string, options: ProxyStartOptions): Promise<number> {
  let config;
  try {
    config = await loadConfig(options.configPath, cwd);
  } catch (err) {
    log.error((err as Error).message);
    return 2;
  }

  if (!(await commandExists("mitmdump"))) {
    log.error("mitmdump not found on PATH. Install with `pip install mitmproxy`.");
    return 2;
  }

  let cert = await inspectCaCert();
  if (!cert.present) {
    log.step("Generating mitmproxy CA certificate (one-time)…");
    cert = await ensureCaCert();
  }
  log.info(`CA cert: ${cert.cerPath}`);

  const runRoot = resolve(cwd, config.reports.outputDir, "proxy-session");
  await ensureDir(runRoot);

  const lan = pickPrimaryLanIp();
  const proxy = new ProxyManager({
    host: config.proxy.host,
    port: config.proxy.port,
    capturedFile: join(runRoot, "raw-requests.jsonl"),
    logFile: join(runRoot, "proxy.log"),
    vendors: config.capture.vendors,
    extraHosts: config.capture.extraHosts
  });

  log.step(`Starting proxy on ${config.proxy.host}:${config.proxy.port}`);
  await proxy.start();
  log.pass("proxy running");
  if (lan) log.info(`Point your phone's Wi-Fi proxy at  ${lan.address}:${config.proxy.port}`);
  log.dim(`Capture file: ${join(runRoot, "raw-requests.jsonl")}`);
  log.dim("Press Ctrl+C to stop.");

  let lastCount = -1;
  const ticker = setInterval(() => {
    const s = proxy.status();
    if (s.capturedCount !== lastCount) {
      lastCount = s.capturedCount;
      const lastEvt = s.lastEvent ? ` · last: ${s.lastEvent.vendor}.${s.lastEvent.event}` : "";
      log.info(`captured: ${s.capturedCount}${lastEvt}`);
    }
  }, 1000);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(ticker);
    log.header(`\nReceived ${signal} — stopping proxy…`);
    await proxy.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await new Promise<void>(() => {
    /* park */
  });
  return 0;
}

export type ProxyClearOptions = {
  configPath?: string;
};

export async function runProxyClear(cwd: string, options: ProxyClearOptions): Promise<number> {
  // Config load is best-effort here — we still want to clear adb even if the
  // config is missing or stale.
  try {
    await loadConfig(options.configPath, cwd);
  } catch {
    /* ignore */
  }

  if (!(await commandExists("adb"))) {
    log.warn("adb not found on PATH — Android proxy clear skipped.");
  } else {
    const device = new AndroidDeviceManager();
    const devices = await device.listDevices().catch(() => []);
    if (devices.length === 0) {
      log.dim("No adb devices online — nothing to clear on Android.");
    } else {
      for (const d of devices) {
        if (d.state !== "device") {
          log.dim(`skip ${d.serial} (state=${d.state})`);
          continue;
        }
        try {
          await device.clearHttpProxy(d.serial);
          log.pass(`cleared adb http_proxy on ${d.serial}`);
        } catch (err) {
          log.warn(`failed on ${d.serial}: ${(err as Error).message}`);
        }
      }
    }
  }

  log.header("iOS note");
  log.info(
    "Apple does not allow programmatic proxy changes. On the iPhone, " +
      "open Settings → Wi-Fi → (i) → Configure Proxy → Off."
  );
  return 0;
}
