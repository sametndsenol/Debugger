import { resolve, join } from "node:path";
import { readFile } from "node:fs/promises";
import { ensureDir } from "../utils/fs.js";
import { log } from "../utils/log.js";
import { renderQrTerminal } from "./qr.js";
import { pickPrimaryLanIp, detectLanIps } from "./lan-ip.js";
import { ensureCaCert, inspectCaCert } from "./ca-cert.js";
import { ProxyManager } from "./proxy-manager.js";
import { FirebaseLogcatManager } from "./firebase-logcat-manager.js";
import { AdbPairManager } from "./adb-pair-manager.js";
import { SetupServer } from "./server/index.js";
import { isPortFree, findFreePort } from "../utils/port.js";
import { commandExists } from "../utils/exec.js";
import { AndroidDeviceManager } from "../device/android-device-manager.js";
import { resolveAdbBinary } from "../device/adb-path.js";
import type { AnalyticsTestConfig } from "../config/schema.js";

export type WizardOptions = {
  cwd: string;
  config: AnalyticsTestConfig;
  focus: "device" | "android" | "ios";
  /** Default true (CLI wizard). Set false for the Electron shell so the
   *  user can toggle the proxy from the GUI. */
  autoStartProxy?: boolean;
  /** Default true (CLI). Set false for headless / Electron boot. */
  printTerminalUi?: boolean;
  /** Absolute path to the mitmproxy capture-script.py. Required when running
   *  packaged (Electron asar) — defaults to the one next to the compiled JS. */
  proxyScriptPath?: string;
};

export type WizardHandle = {
  shutdown(): Promise<void>;
  readonly setupUrl: string;
  readonly localUrl: string;
  readonly deepLinkUrl: string;
  readonly lanIp: string;
};

export async function startWizard(opts: WizardOptions): Promise<WizardHandle> {
  const { config, focus, cwd } = opts;
  const autoStartProxy = opts.autoStartProxy ?? true;
  const printTerminalUi = opts.printTerminalUi ?? true;

  if (printTerminalUi) log.header("analytics-test setup wizard");

  // 1. mitmdump availability check.
  //    - autoStartProxy=true (CLI): hard fail if missing — no silent fallback.
  //    - autoStartProxy=false (Electron shell): warn only. The GUI surfaces
  //      the missing-tool state via /api/status; the user can install
  //      mitmproxy and click "Start proxy" later.
  if (!(await commandExists("mitmdump"))) {
    if (autoStartProxy) {
      throw new Error(
        "mitmdump not found on PATH. Install with `pip install mitmproxy` and re-run."
      );
    }
    if (printTerminalUi) log.warn("mitmdump not found — proxy will be unavailable until installed.");
  }

  // 2. Pick LAN IP. Required so the phone can reach the setup page + proxy.
  const lan = pickPrimaryLanIp();
  if (!lan) {
    const all = detectLanIps();
    throw new Error(
      `Could not find a usable LAN IPv4. Candidates: ${
        all.length ? all.map((a) => `${a.iface}=${a.address}`).join(", ") : "<none>"
      }. Connect to Wi-Fi and try again.`
    );
  }
  if (printTerminalUi) log.info(`LAN IP: ${lan.address} (via ${lan.iface})`);

  // 3. Ports.
  //    - Proxy port: only required free when WE auto-start the proxy (CLI). In
  //      the Electron shell the proxy is user-started and the runner kills any
  //      orphan on the port first, so a busy port here must NOT crash boot
  //      (that's what made the app "not open" after an unclean shutdown left a
  //      mitmdump holding the port).
  //    - Setup web port: if busy (e.g. a previous instance that didn't fully
  //      quit), fall back to the next free port instead of failing — the app
  //      window opens regardless; only the local URL/QR port changes.
  if (autoStartProxy) {
    await assertPortFree(config.proxy.port, "proxy");
  }
  let webPort = config.setup.webPort;
  if (!(await isPortFree(webPort, config.setup.bindHost === "0.0.0.0" ? "0.0.0.0" : config.setup.bindHost))) {
    const fallback = await findFreePort(webPort + 1);
    if (!fallback) {
      throw new Error(
        `Setup web port ${webPort} is in use and no free port was found nearby. ` +
          `Close the other Analytics Test window (or whatever holds the port) and relaunch.`
      );
    }
    if (printTerminalUi) log.warn(`Setup web port ${webPort} busy — using ${fallback} instead.`);
    webPort = fallback;
  }

  // 4. CA certificate — always ensure a clean, branded, EKU-less CA. We
  //    generate this ourselves (node-forge) rather than letting mitmdump do
  //    it: mitmdump's default CA wrongly carries an EKU extension that
  //    strict production app validators reject. If a legacy mitmproxy cert
  //    is already on disk, ensureCaCert() backs it up and replaces it.
  if (printTerminalUi) log.step("Ensuring branded CA certificate (Analytics Test CA)…");
  const cert = await ensureCaCert();
  if (printTerminalUi) {
    log.info(`CA cert: ${cert.cerPath}`);
    if (cert.sha1) log.dim(`SHA-1:   ${cert.sha1}`);
  }

  // 5. Start managed proxy + setup server.
  const runRoot = resolve(cwd, config.reports.outputDir, "setup-session");
  await ensureDir(runRoot);

  // Bank mode chosen in the UI survives restarts via proxy-mode.json.
  const proxyModeFile = join(cwd, "proxy-mode.json");
  let analyticsOnly = config.capture.analyticsOnly;
  const extraHosts = new Set(config.capture.extraHosts);
  try {
    const saved = JSON.parse(await readFile(proxyModeFile, "utf8")) as { analyticsOnly?: unknown; extraHosts?: unknown };
    if (typeof saved.analyticsOnly === "boolean") analyticsOnly = saved.analyticsOnly;
    // Hosts the user chose to capture from the connections list ("Yakala").
    if (Array.isArray(saved.extraHosts)) {
      for (const h of saved.extraHosts) if (typeof h === "string" && h) extraHosts.add(h);
    }
  } catch {
    // no saved choice yet
  }

  const proxy = new ProxyManager({
    host: config.proxy.host,
    port: config.proxy.port,
    capturedFile: join(runRoot, "raw-requests.jsonl"),
    logFile: join(runRoot, "proxy.log"),
    vendors: config.capture.vendors,
    extraHosts: [...extraHosts],
    scriptPath: opts.proxyScriptPath,
    captureAll: config.capture.captureAll,
    analyticsOnly
  });
  if (autoStartProxy) {
    if (printTerminalUi) log.step(`Starting proxy on ${config.proxy.host}:${config.proxy.port}`);
    await proxy.start();
  } else if (printTerminalUi) {
    log.dim(`Proxy not auto-started — user controls via /api/proxy/start.`);
  }

  // Android Firebase/GA4 logcat capture (no proxy/cert). Only wired when adb
  // is available; feeds the same live buffer as the proxy. Prefers the bundled
  // adb (shipped with the app) so this works with zero user install.
  const adbBinary = await resolveAdbBinary();
  const firebaseLogcat = adbBinary ? new FirebaseLogcatManager(proxy, adbBinary) : undefined;
  const adbPair = adbBinary ? new AdbPairManager(adbBinary) : undefined;

  const server = new SetupServer({
    bindHost: config.setup.bindHost,
    webPort,
    proxyHost: lan.address,
    proxyPort: config.proxy.port,
    lanIp: lan.address,
    deepLinkScheme: config.setup.deepLinkScheme,
    proxy,
    firebaseLogcat,
    adbPair,
    androidPackageName: config.android.packageName,
    initialCert: cert,
    reportsDir: resolve(cwd, config.reports.outputDir),
    adbBinary: adbBinary ?? undefined,
    proxyModeFile
  });
  if (printTerminalUi) log.step(`Starting setup web server on ${config.setup.bindHost}:${webPort}`);
  await server.start();

  // 6. Try emulator auto-proxy if Android focus + an emulator is online.
  //    Only when we actually started the proxy — otherwise nothing to point at.
  if (autoStartProxy && focus !== "ios") {
    await tryAutoSetEmulatorProxy(lan.address, config.proxy.port, printTerminalUi);
  } else if (printTerminalUi && focus === "ios") {
    log.dim(
      `iOS focus: not setting proxy automatically. The setup page walks you ` +
        `through Settings → Wi-Fi → Configure Proxy → Manual.`
    );
  }

  // 7. Print URLs + terminal QR.
  const focusPath =
    focus === "android" ? "/setup/android" : focus === "ios" ? "/setup/ios" : "/setup";
  const setupUrl = `http://${lan.address}:${webPort}${focusPath}`;
  const localUrl = `http://localhost:${webPort}${focusPath}`;
  const deepLink = `${config.setup.deepLinkScheme}://debug?proxyHost=${encodeURIComponent(
    lan.address
  )}&proxyPort=${config.proxy.port}`;

  if (printTerminalUi) {
    log.header("Open this on the phone:");
    log.info(`  ${setupUrl}`);
    log.dim(`  (local: ${localUrl})`);
    log.dim(`  Proxy: ${lan.address}:${config.proxy.port}`);
    if (focus !== "ios") log.dim(`  Deep link: ${deepLink}`);
    log.header("Scan with the phone camera:");
    process.stdout.write(await renderQrTerminal(setupUrl));
    log.dim("\nPress Ctrl+C to stop the proxy and the setup server.");
  }

  return {
    lanIp: lan.address,
    setupUrl,
    localUrl,
    deepLinkUrl: deepLink,
    async shutdown() {
      try {
        await server.stop();
      } catch {
        /* best-effort */
      }
      try {
        adbPair?.stop();
        await firebaseLogcat?.stop();
      } catch {
        /* best-effort */
      }
      try {
        await proxy.stop();
      } catch {
        /* best-effort */
      }
      if (autoStartProxy && focus !== "ios") {
        await tryClearEmulatorProxy();
      }
    }
  };
}

async function assertPortFree(port: number, label: string): Promise<void> {
  const free = await isPortFree(port);
  if (!free) {
    throw new Error(
      `Port ${port} (${label}) is in use. Stop the other process or change it in analytics-test.config.yaml.`
    );
  }
}

async function tryAutoSetEmulatorProxy(
  _lan: string,
  port: number,
  printTerminalUi: boolean
): Promise<void> {
  const adbBinary = await resolveAdbBinary();
  if (!adbBinary) {
    if (printTerminalUi) log.dim("adb not available — skipping emulator proxy auto-setup.");
    return;
  }
  const device = new AndroidDeviceManager(adbBinary);
  const devices = await device.listDevices().catch(() => []);
  const emulators = devices.filter((d) => d.state === "device" && d.serial.startsWith("emulator-"));
  if (emulators.length === 0) {
    if (printTerminalUi)
      log.dim("No Android emulator online — skipping auto-proxy. Physical device? Use the QR.");
    return;
  }
  for (const em of emulators) {
    try {
      await device.setHttpProxy(em.serial, "10.0.2.2", port);
      if (printTerminalUi) log.pass(`emulator ${em.serial} proxy → 10.0.2.2:${port}`);
    } catch (err) {
      if (printTerminalUi)
        log.warn(`emulator ${em.serial}: failed to set proxy — ${(err as Error).message}`);
    }
  }
}

async function tryClearEmulatorProxy(): Promise<void> {
  const adbBinary = await resolveAdbBinary();
  if (!adbBinary) return;
  const device = new AndroidDeviceManager(adbBinary);
  const devices = await device.listDevices().catch(() => []);
  for (const d of devices) {
    if (d.state !== "device") continue;
    if (!d.serial.startsWith("emulator-")) continue;
    try {
      await device.clearHttpProxy(d.serial);
      log.pass(`cleared proxy on ${d.serial}`);
    } catch {
      /* best-effort */
    }
  }
}
