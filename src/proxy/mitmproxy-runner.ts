import { execa, type Subprocess } from "execa";
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { ensureDir } from "../utils/fs.js";
import { allHostPatterns } from "../normalizers/endpoints.js";
import type { Vendor } from "../config/schema.js";

export type MitmproxyOptions = {
  host: string;
  port: number;
  outputFile: string;
  logFile: string;
  vendors: Vendor[];
  extraHosts: string[];
  binary?: string;
  scriptPath?: string;
  /** When true, mitmdump captures EVERY request, not just the analytics
   *  host filter list. Use for debugging when an SDK uses an unexpected
   *  host. UI surfaces these as vendor="unknown". */
  captureAll?: boolean;
};

export class MitmproxyRunner {
  private proc: Subprocess | null = null;
  private readonly opts: MitmproxyOptions;

  constructor(opts: MitmproxyOptions) {
    this.opts = opts;
  }

  async start(): Promise<void> {
    await ensureDir(dirname(this.opts.outputFile));
    await ensureDir(dirname(this.opts.logFile));

    const script = this.opts.scriptPath ?? defaultScriptPath();
    const hosts = filterHostsByVendor(this.opts.vendors, this.opts.extraHosts).join(",");

    const args = [
      "--listen-host",
      this.opts.host,
      "--listen-port",
      String(this.opts.port),
      "--set",
      `analytics_output=${this.opts.outputFile}`,
      "--set",
      `analytics_hosts=${hosts}`,
      "--set",
      `analytics_capture_all=${this.opts.captureAll ? "true" : "false"}`,
      "-s",
      script,
      "--quiet"
    ];

    const proc = execa(this.opts.binary ?? "mitmdump", args, {
      reject: false,
      buffer: false,
      stdin: "ignore"
    });

    const logStream = createWriteStream(this.opts.logFile, { flags: "a" });
    proc.stdout?.pipe(logStream, { end: false });
    proc.stderr?.pipe(logStream, { end: false });

    this.proc = proc;

    await this.waitUntilListening();
  }

  async stop(): Promise<void> {
    if (!this.proc) return;
    const proc = this.proc;
    this.proc = null;
    proc.kill("SIGTERM");
    const killGuard = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        /* already exited */
      }
    }, 5000);
    try {
      await proc;
    } catch {
      /* expected exit-on-signal */
    } finally {
      clearTimeout(killGuard);
    }
  }

  private async waitUntilListening(): Promise<void> {
    const deadline = Date.now() + 15_000;
    const { port, host } = this.opts;
    while (Date.now() < deadline) {
      if (this.proc === null || (this.proc as Subprocess).exitCode !== null) {
        throw new Error(
          `mitmdump exited before binding ${host}:${port}. Check the proxy log for details.`
        );
      }
      const reachable = await tcpProbe(host, port);
      if (reachable) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for mitmdump to bind ${host}:${port}`);
  }
}

function defaultScriptPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "capture-script.py");
}

function filterHostsByVendor(vendors: Vendor[], extra: string[]): string[] {
  const all = allHostPatterns(extra);
  const vendorPrefix: Record<Vendor, string[]> = {
    firebase: [
      "app-measurement",
      "app-analytics-services",
      "firebase-settings.crashlytics",
      "firebaseinstallations",
      "firebaseremoteconfig",
      "firebaselogging",
      "crashlyticsreports"
    ],
    ga4: ["google-analytics", "analytics.google.com"],
    adjust: ["adjust"],
    appsflyer: ["appsflyer"],
    facebook: ["facebook.com"],
    tiktok: ["tiktok", "byteoversea"],
    insider: ["useinsider", "inicontent"],
    amplitude: ["amplitude"]
  };
  const allowed = new Set<string>(extra);
  for (const v of vendors) {
    for (const prefix of vendorPrefix[v] ?? []) {
      for (const host of all) {
        if (host.includes(prefix)) allowed.add(host);
      }
    }
  }
  return [...allowed];
}

async function tcpProbe(host: string, port: number): Promise<boolean> {
  const { createConnection } = await import("node:net");
  return new Promise((resolveProbe) => {
    const socket = createConnection({ host, port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolveProbe(ok);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(500, () => done(false));
  });
}
