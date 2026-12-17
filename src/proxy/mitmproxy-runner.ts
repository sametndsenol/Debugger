import { execa, type Subprocess } from "execa";
import { createWriteStream, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join, delimiter } from "node:path";
import { homedir } from "node:os";
import { ensureDir } from "../utils/fs.js";
import { allHostPatterns } from "../normalizers/endpoints.js";
import { commandExists, killProcessOnPort } from "../utils/exec.js";
import type { Vendor } from "../config/schema.js";

// Directories where mitmdump commonly lives but which a macOS GUI app (launched
// from Finder/Dock) does NOT get on its PATH — GUI apps inherit only a minimal
// PATH (/usr/bin:/bin:/usr/sbin:/sbin), so a `brew install mitmproxy` binary is
// invisible unless we look here explicitly.
function bundledMitmdumpCandidates(exe: string): string[] {
  const out: string[] = [];
  // On macOS mitmproxy is bundled as a .app; the launcher sits inside it and
  // needs its sibling Frameworks, so point at the binary within the bundle.
  // Other platforms ship the binary directly under mitmproxy/.
  const rels =
    process.platform === "darwin"
      ? [join("mitmproxy.app", "Contents", "MacOS", exe), exe]
      : [exe];
  // Packaged Electron: <app>/Contents/Resources/mitmproxy (mac) or resources/ (win).
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    for (const rel of rels) out.push(join(resourcesPath, "mitmproxy", rel));
  }
  // Dev / unpackaged: resources-bin/mitmproxy at the repo root (this file runs
  // from dist/proxy or src/proxy, so two levels up is the repo root).
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const base = resolve(here, "..", "..", "resources-bin", "mitmproxy");
    for (const rel of rels) out.push(join(base, rel));
  } catch {
    /* import.meta unavailable */
  }
  return out;
}

function commonBinDirs(): string[] {
  const home = homedir();
  return [
    "/opt/homebrew/bin", // Apple Silicon Homebrew
    "/usr/local/bin", // Intel Homebrew / manual installs
    join(home, ".local", "bin"), // pip --user / pipx
    "/opt/local/bin", // MacPorts
    "/usr/bin"
  ];
}

/** How to launch mitmdump: an executable plus any args that must precede
 *  mitmdump's own (the bundled Windows build runs a launcher script). */
export type MitmdumpCommand = { file: string; prefixArgs: string[] };

// Windows bundle layout — keep in sync with scripts/fetch-mitmproxy.cjs and
// scripts/verify-bundle.cjs. Embedded python.org Python (renamed so the process
// is recognisable and killProcessOnPort's "mitmdump" image filter matches) +
// mitmproxy wheels, instead of the AV-quarantined standalone mitmdump.exe.
const WIN_EMBED_PY = join("python", "mitmdump-python.exe");
const WIN_EMBED_LAUNCHER = "mitmdump-launcher.py";

/** Roots that may hold the bundled mitmproxy: packaged resources first, then
 *  the dev-staged resources-bin/mitmproxy at the repo root. */
function bundledMitmproxyRoots(): string[] {
  const roots: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) roots.push(join(resourcesPath, "mitmproxy"));
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    roots.push(resolve(here, "..", "..", "resources-bin", "mitmproxy"));
  } catch {
    /* import.meta unavailable */
  }
  return roots;
}

/**
 * Resolve how to run mitmdump. Prefers an explicit override, then the bundled
 * copy, then known absolute install locations (so a Finder-launched app still
 * finds a brew/pipx install), then PATH. Throws a clear, actionable error if
 * none of those work — instead of silently failing and leaving the phone offline.
 */
export async function resolveMitmdumpCommand(explicit?: string): Promise<MitmdumpCommand> {
  if (explicit && explicit !== "mitmdump") {
    if (existsSync(explicit)) return { file: explicit, prefixArgs: [] };
  }
  const exe = process.platform === "win32" ? "mitmdump.exe" : "mitmdump";

  // 1a. Windows bundle: embedded Python + launcher script.
  if (process.platform === "win32") {
    for (const root of bundledMitmproxyRoots()) {
      const py = join(root, WIN_EMBED_PY);
      const launcher = join(root, WIN_EMBED_LAUNCHER);
      if (existsSync(py) && existsSync(launcher)) return { file: py, prefixArgs: [launcher] };
    }
  }

  // 1b. Bundled standalone binary (macOS .app / Linux; legacy Windows builds).
  for (const candidate of bundledMitmdumpCandidates(exe)) {
    if (existsSync(candidate)) return { file: candidate, prefixArgs: [] };
  }

  // 2. Known install locations (covers brew/pipx even under a minimal GUI PATH).
  for (const dir of commonBinDirs()) {
    const candidate = join(dir, exe);
    if (existsSync(candidate)) return { file: candidate, prefixArgs: [] };
  }
  // 3. Fall back to PATH (covers Windows/conda or apps launched from a shell).
  if (await commandExists("mitmdump")) return { file: "mitmdump", prefixArgs: [] };

  // Packaged app but the bundle is gone/incomplete: the files shipped with the
  // installer, so something removed them after install — almost always
  // antivirus quarantine. Say so, with the exact folder to whitelist.
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath && existsSync(join(resourcesPath, "app.asar"))) {
    const dir = join(resourcesPath, "mitmproxy");
    throw new Error(
      `Uygulamayla gelen mitmproxy dosyaları eksik (${dir}). Kurulumdan sonra silinmişler — ` +
        "büyük ihtimalle antivirüs karantinaya aldı. Windows Güvenliği → Koruma geçmişi'ne bakın, " +
        "bu klasörü istisnaya ekleyip uygulamayı yeniden kurun (şirket bilgisayarında IT'den isteyin). " +
        "Alternatif: mitmproxy'yi ayrıca kurun (`pip install mitmproxy`), uygulama onu kullanır."
    );
  }
  throw new Error(
    "mitmdump bulunamadı. macOS: `brew install mitmproxy` çalıştırıp uygulamayı yeniden başlatın. " +
      "Windows/Linux: `pip install mitmproxy`. (mitmproxy kurulu değilse proxy başlayamaz ve telefon internete çıkamaz.)"
  );
}

/** Back-compat: path of the executable that will be launched. */
export async function resolveMitmdumpBinary(explicit?: string): Promise<string> {
  return (await resolveMitmdumpCommand(explicit)).file;
}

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
  /** "Bank mode": only TLS-intercept the known analytics hosts (+extraHosts).
   *  Every other connection is tunnelled through untouched, so apps that pin
   *  their own API certificate (banks, fintech) keep working while their
   *  Firebase/Adjust/… traffic is still decrypted and captured. */
  analyticsOnly?: boolean;
  /** JSONL file the addon appends every CONNECT host / TLS failure to. */
  connectionsFile?: string;
};

/** Substrings that mark a host as analytics even when it lives on the
 *  customer's own domain — e.g. Dataroid is often self-hosted by banks
 *  (dataroid.<bank>.com.tr / <bank>-dataroid…), so no fixed hostname exists. */
export const ANALYTICS_HOST_KEYWORDS = ["dataroid"];

/** Build one mitmproxy `allow_hosts` regex matching the analytics hosts (and
 *  any subdomain) plus any host containing an ANALYTICS_HOST_KEYWORDS entry.
 *  mitmproxy tests it against "host:port". Patterns may carry a path
 *  (google-analytics.com/g/collect): only the host part matters here. */
export function analyticsAllowHostsRegex(extraHosts: string[]): string {
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hosts = new Set<string>();
  for (const p of allHostPatterns(extraHosts)) {
    const host = p.trim().replace(/^[a-z]+:\/\//i, "").split("/")[0]!.toLowerCase();
    if (host) hosts.add(host);
  }
  const suffixes = [...hosts].map(esc).join("|");
  const keywords = ANALYTICS_HOST_KEYWORDS.map(esc).join("|");
  return `^(?:(?:.*\\.)?(?:${suffixes})|[^:]*(?:${keywords})[^:]*)(?::\\d+)?$`;
}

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
    if (this.opts.connectionsFile) {
      args.push("--set", `analytics_connections=${this.opts.connectionsFile}`);
    }
    if (this.opts.analyticsOnly) {
      args.push("--allow-hosts", analyticsAllowHostsRegex(this.opts.extraHosts));
    }

    // Resolve mitmdump up front so a missing install fails loudly here (the
    // caller surfaces this message in the UI) rather than hanging/30s-timing-out.
    const cmd = await resolveMitmdumpCommand(this.opts.binary);

    // Clear any orphaned mitmdump still holding our port (left behind by a
    // force-quit/crash where graceful shutdown never ran). Without this the
    // new instance fails to bind with "address already in use" and the phone
    // goes offline. Targeted to mitmdump only, so unrelated services are safe.
    const killed = await killProcessOnPort(this.opts.port);
    if (killed.length > 0) {
      await new Promise((r) => setTimeout(r, 300)); // let the OS release the socket
    }

    // Prepend the common bin dirs to PATH for the child so any helper lookups
    // (and brew's mitmdump shim) resolve even under a minimal GUI PATH.
    const childPath = [...commonBinDirs(), process.env.PATH ?? ""].join(delimiter);

    const proc = execa(cmd.file, [...cmd.prefixArgs, ...args], {
      reject: false,
      buffer: false,
      stdin: "ignore",
      // PYTHONDONTWRITEBYTECODE: the embedded Windows Python would otherwise
      // try to write __pycache__ into the install dir on every start.
      env: { ...process.env, PATH: childPath, PYTHONDONTWRITEBYTECODE: "1" }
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

    // Safety net: if the signal didn't take (orphaned child, detached on
    // Windows), force-kill whatever mitmdump still holds the port so the next
    // start — or another app — can bind it cleanly.
    try {
      await killProcessOnPort(this.opts.port);
    } catch {
      /* best-effort cleanup */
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
    amplitude: ["amplitude"],
    dataroid: ["dataroid"]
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
