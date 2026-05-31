import { resolve } from "node:path";
import { homedir } from "node:os";
import { tryRun, commandExists } from "../../utils/exec.js";
import { pathExists } from "../../utils/fs.js";
import { isPortFree } from "../../utils/port.js";
import { log } from "../../utils/log.js";
import { loadConfig } from "../../config/load.js";
import { DEFAULT_CONFIG_FILENAME } from "../../config/schema.js";
import { ensureCaCert, inspectCaCert } from "../../setup/ca-cert.js";
import { pickPrimaryLanIp } from "../../setup/lan-ip.js";
import { AndroidDeviceManager } from "../../device/android-device-manager.js";

export type DoctorOptions = {
  platform: "android" | "ios";
  configPath?: string;
  json?: boolean;
  fix?: boolean;
};

type CheckResult = {
  name: string;
  status: "pass" | "warn" | "fail";
  detail?: string;
  remediation?: string;
  fixed?: boolean;
};

export async function runDoctor(cwd: string, options: DoctorOptions): Promise<number> {
  const checks: CheckResult[] = [];

  checks.push(await checkNode());
  checks.push(
    await checkCommandVersion(
      "mitmdump",
      ["--version"],
      "Install mitmproxy: pip install mitmproxy"
    )
  );

  if (options.platform === "android") {
    checks.push(
      await checkCommandVersion(
        "adb",
        ["--version"],
        "Install Android Platform Tools: https://developer.android.com/tools/releases/platform-tools"
      )
    );
    checks.push(
      await checkCommandVersion(
        "maestro",
        ["--version"],
        "Install Maestro: https://maestro.mobile.dev/getting-started/installing-maestro"
      )
    );
    checks.push(await checkAdbDevice(options.fix === true, await configProxyPort(cwd, options.configPath)));
  } else {
    checks.push(
      await checkCommandVersion(
        "maestro",
        ["--version"],
        "Install Maestro: https://maestro.mobile.dev/getting-started/installing-maestro"
      )
    );
    checks.push(await checkLanIp());
    checks.push(iosManualReminder("Wi-Fi proxy configured manually (iPhone Settings → Wi-Fi)"));
    checks.push(iosManualReminder("CA certificate profile installed + trusted (Cert Trust Settings)"));
  }

  checks.push(await checkConfig(cwd, options.configPath));
  checks.push(await checkPortFree(cwd, options.configPath));
  checks.push(await checkMitmproxyCa(options.fix === true));

  if (options.json) {
    process.stdout.write(JSON.stringify({ checks, summary: summarize(checks) }, null, 2) + "\n");
  } else {
    for (const c of checks) printCheck(c);
    const s = summarize(checks);
    log.header("Result:");
    if (s.failed === 0) {
      log.pass(`Ready to run${s.warned > 0 ? ` (with ${s.warned} warning${s.warned === 1 ? "" : "s"})` : ""}.`);
    } else {
      log.fail(`${s.failed} thing${s.failed === 1 ? "" : "s"} left.`);
    }
  }

  return summarize(checks).failed > 0 ? 1 : 0;
}

function summarize(checks: CheckResult[]) {
  let passed = 0;
  let warned = 0;
  let failed = 0;
  for (const c of checks) {
    if (c.status === "pass") passed += 1;
    else if (c.status === "warn") warned += 1;
    else failed += 1;
  }
  return { passed, warned, failed, total: checks.length };
}

function printCheck(c: CheckResult): void {
  const detail = c.detail ? ` — ${c.detail}` : "";
  const remediation = c.remediation ? `\n      → ${c.remediation}` : "";
  const fixedTag = c.fixed ? " (auto-fixed)" : "";
  if (c.status === "pass") log.pass(`${c.name}${detail}${fixedTag}`);
  else if (c.status === "warn") log.warn(`${c.name}${detail}${remediation}`);
  else log.fail(`${c.name}${detail}${remediation}`);
}

async function checkNode(): Promise<CheckResult> {
  const major = Number(process.versions.node.split(".")[0]);
  if (Number.isFinite(major) && major >= 20) {
    return { name: "Node >= 20", status: "pass", detail: process.version };
  }
  return {
    name: "Node >= 20",
    status: "fail",
    detail: process.version,
    remediation: "Upgrade to Node 20+ (https://nodejs.org)"
  };
}

async function checkCommandVersion(
  cmd: string,
  args: string[],
  install: string
): Promise<CheckResult> {
  const exists = await commandExists(cmd);
  if (!exists) {
    return { name: `${cmd} on PATH`, status: "fail", remediation: install };
  }
  const r = await tryRun(cmd, args);
  return {
    name: `${cmd} on PATH`,
    status: "pass",
    detail: r ? (r.stdout || r.stderr).split(/\r?\n/)[0] : "found"
  };
}

async function checkAdbDevice(fix: boolean, proxyPort: number): Promise<CheckResult> {
  const r = await tryRun("adb", ["devices"]);
  if (!r) {
    return {
      name: "adb device connected",
      status: "fail",
      remediation: "Start the Android emulator or connect a USB device with USB-debugging enabled."
    };
  }
  const lines = r.stdout.split(/\r?\n/).slice(1).filter((l) => l.includes("\t"));
  const ready = lines.filter((l) => l.endsWith("\tdevice"));
  if (ready.length === 0) {
    return {
      name: "adb device connected",
      status: "fail",
      detail: "no devices in state 'device'",
      remediation: "Run: emulator -list-avds; emulator -avd <name>"
    };
  }
  const serials = ready.map((l) => l.split("\t")[0]!).filter(Boolean);
  let fixed = false;
  if (fix) {
    const device = new AndroidDeviceManager();
    for (const serial of serials) {
      if (!serial.startsWith("emulator-")) continue;
      try {
        await device.setHttpProxy(serial, "10.0.2.2", proxyPort);
        fixed = true;
      } catch {
        /* keep going */
      }
    }
  }
  return {
    name: "adb device connected",
    status: "pass",
    detail: serials.join(", "),
    fixed
  };
}

async function configProxyPort(cwd: string, explicit?: string): Promise<number> {
  try {
    const cfg = await loadConfig(explicit, cwd);
    return cfg.proxy.port;
  } catch {
    return DEFAULT_PROXY_PORT;
  }
}

async function checkLanIp(): Promise<CheckResult> {
  const lan = pickPrimaryLanIp();
  if (!lan) {
    return {
      name: "LAN IPv4 detected",
      status: "fail",
      detail: "no usable network interface",
      remediation: "Connect to Wi-Fi or Ethernet so the iPhone can reach this machine."
    };
  }
  return {
    name: "LAN IPv4 detected",
    status: "pass",
    detail: `${lan.address} (via ${lan.iface})`
  };
}

function iosManualReminder(label: string): CheckResult {
  return {
    name: label,
    status: "warn",
    detail: "manual step — analytics-test cannot verify automatically",
    remediation: "Run `analytics-test setup ios` for a guided walkthrough."
  };
}

async function checkConfig(cwd: string, explicit?: string): Promise<CheckResult> {
  const path = explicit ?? resolve(cwd, DEFAULT_CONFIG_FILENAME);
  if (!(await pathExists(path))) {
    return {
      name: "analytics-test.config.yaml present",
      status: "fail",
      detail: path,
      remediation: "Run: analytics-test init"
    };
  }
  try {
    const cfg = await loadConfig(explicit, cwd);
    return {
      name: "analytics-test.config.yaml valid",
      status: "pass",
      detail: `package=${cfg.android.packageName}, proxy=${cfg.proxy.port}, web=${cfg.setup.webPort}`
    };
  } catch (err) {
    return {
      name: "analytics-test.config.yaml valid",
      status: "fail",
      detail: (err as Error).message.split("\n")[0]
    };
  }
}

async function checkPortFree(cwd: string, explicit?: string): Promise<CheckResult> {
  let proxyPort = DEFAULT_PROXY_PORT;
  let webPort = DEFAULT_WEB_PORT;
  try {
    const cfg = await loadConfig(explicit, cwd);
    proxyPort = cfg.proxy.port;
    webPort = cfg.setup.webPort;
  } catch {
    /* fall back */
  }
  const [pf, wf] = await Promise.all([isPortFree(proxyPort), isPortFree(webPort)]);
  if (pf && wf) {
    return { name: `Ports ${proxyPort} + ${webPort} free`, status: "pass" };
  }
  const busy = [pf ? null : proxyPort, wf ? null : webPort].filter(Boolean);
  return {
    name: `Ports ${proxyPort} + ${webPort} free`,
    status: "warn",
    detail: `in use: ${busy.join(", ")}`,
    remediation: `Stop the process holding the port, or change it in analytics-test.config.yaml.`
  };
}

async function checkMitmproxyCa(fix: boolean): Promise<CheckResult> {
  let cert = await inspectCaCert();
  let fixed = false;
  if (!cert.present && fix) {
    try {
      cert = await ensureCaCert();
      fixed = true;
    } catch (err) {
      return {
        name: "mitmproxy CA generated",
        status: "fail",
        detail: (err as Error).message
      };
    }
  }
  if (cert.present) {
    return { name: "mitmproxy CA generated", status: "pass", detail: cert.cerPath, fixed };
  }
  return {
    name: "mitmproxy CA generated",
    status: "warn",
    detail: `${cert.cerPath} missing`,
    remediation: "Run `analytics-test setup android` (or pass --fix) to auto-generate."
  };
}

export const DEFAULT_PROXY_PORT = 2000;
export const DEFAULT_WEB_PORT = 9080;
const _homedir = homedir; // keep import in graph
void _homedir;
