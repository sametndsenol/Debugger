import { createServer, type Server } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { buildRouter, sendHtml, sendJson, sendText, readRequestBody } from "./router.js";
import { renderPicker, renderAndroidPage, renderIosPage, type SetupContext } from "./pages.js";
import { renderHome } from "./pages-home.js";
import { renderLive } from "./pages-live.js";
import { renderAi } from "./pages-ai.js";
import { buildSampleCsv } from "./sample-csv.js";
import { LOGO_PNG_BASE64 } from "./logo.js";
import { readAiSettings, writeAiSettings, publicAiSettings } from "../../ai/ai-settings.js";
import { parseSpecWithProvider } from "../../ai/spec-parser.js";
import { parseCanonicalSpec } from "../../ai/canonical-spec.js";
import { evaluateSpec } from "../../ai/spec-validator.js";
import { buildSpecCsv, buildSpecReportHtml } from "../../ai/spec-report.js";
import type { Vendor } from "../../config/schema.js";
import type { ProxyManager } from "../proxy-manager.js";
import type { FirebaseLogcatManager } from "../firebase-logcat-manager.js";
import type { AdbPairManager } from "../adb-pair-manager.js";
import type { CaCertInfo } from "../ca-cert.js";
import { inspectCaCert } from "../ca-cert.js";
import { AndroidDeviceManager } from "../../device/android-device-manager.js";
import { renderQr } from "../qr.js";
import { pickPrimaryLanIp } from "../lan-ip.js";
import { androidSystemCertHash } from "../android-ca.js";

export type SetupServerOptions = {
  bindHost: string;
  webPort: number;
  proxyHost: string;
  proxyPort: number;
  lanIp: string;
  deepLinkScheme: string;
  proxy: ProxyManager;
  /** Android Firebase/GA4 logcat capture (no proxy/cert). Optional: only wired
   *  when running with adb available. */
  firebaseLogcat?: FirebaseLogcatManager;
  /** Android wireless-debugging QR pairing. Optional: adb must be available. */
  adbPair?: AdbPairManager;
  /** Default Android package name to prefill the Firebase logcat capture form. */
  androidPackageName?: string;
  initialCert: CaCertInfo;
  /** Absolute path to the run-output directory. Retained for callers that
   *  configure an output location; the server no longer serves report views. */
  reportsDir: string;
  /** adb binary to use for device endpoints. Defaults to PATH "adb"; the
   *  wizard passes the bundled adb so these work with zero user install. */
  adbBinary?: string;
  /** Where the UI's bank-mode choice is persisted. */
  proxyModeFile?: string;
};

export class SetupServer {
  private server: Server | null = null;
  private readonly opts: SetupServerOptions;
  private readonly device: AndroidDeviceManager;
  private contextCache: SetupContext;

  constructor(opts: SetupServerOptions) {
    this.opts = opts;
    this.device = new AndroidDeviceManager(opts.adbBinary);
    this.contextCache = buildContext(opts, opts.initialCert);
  }

  url(path = "/setup"): string {
    return `http://${this.opts.lanIp}:${this.opts.webPort}${path}`;
  }

  localUrl(path = "/setup"): string {
    return `http://localhost:${this.opts.webPort}${path}`;
  }

  async start(): Promise<void> {
    const handler = this.buildHandler();
    this.server = createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((resolveFn, rejectFn) => {
      this.server!.once("error", rejectFn);
      this.server!.listen(this.opts.webPort, this.opts.bindHost, () => {
        resolveFn();
      });
    });
  }

  async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    if (!srv) return;
    await new Promise<void>((resolveFn) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolveFn();
      };
      srv.close(() => finish());
      // The live debug page polls every few seconds over keep-alive
      // connections. Those idle sockets keep server.close()'s callback from
      // ever firing, which would hang the app's graceful shutdown (and leave
      // the single-instance lock held, so the next launch silently quits).
      // Drop them so close() can complete.
      (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
      // Hard failsafe in case a socket still refuses to die.
      setTimeout(finish, 1500).unref?.();
    });
  }

  private buildHandler() {
    return buildRouter([
      {
        path: "/logo.png",
        handler: (_req, res) => {
          res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=86400" });
          res.end(Buffer.from(LOGO_PNG_BASE64, "base64"));
        }
      },
      {
        path: "/",
        handler: async (_req, res) => sendHtml(res, renderHome(await this.refreshedContext()))
      },
      { path: "/setup", handler: async (_req, res) => sendHtml(res, await renderPicker(await this.refreshedContext())) },
      { path: "/setup/android", handler: async (_req, res) => sendHtml(res, await renderAndroidPage(await this.refreshedContext())) },
      { path: "/setup/ios", handler: async (_req, res) => sendHtml(res, await renderIosPage(await this.refreshedContext())) },
      { path: "/live", handler: async (_req, res) => sendHtml(res, renderLive()) },
      {
        path: "/ai",
        handler: async (_req, res) => {
          const settings = await readAiSettings();
          sendHtml(res, renderAi({ settings: publicAiSettings(settings) }));
        }
      },
      {
        path: "/api/ai/settings",
        handler: async (_req, res) => {
          const settings = await readAiSettings();
          sendJson(res, 200, publicAiSettings(settings));
        }
      },
      {
        method: "POST",
        path: "/api/ai/settings",
        handler: async (req, res) => {
          const body = await readRequestBody(req);
          let patch: { provider?: string; apiKey?: string; model?: string; baseUrl?: string } = {};
          try {
            patch = JSON.parse(body) as typeof patch;
          } catch {
            sendJson(res, 400, { ok: false, error: "invalid JSON" });
            return;
          }
          await writeAiSettings({
            provider: patch.provider,
            apiKey: patch.apiKey,
            model: patch.model,
            baseUrl: patch.baseUrl
          });
          sendJson(res, 200, { ok: true, settings: publicAiSettings(await readAiSettings()) });
        }
      },
      {
        method: "POST",
        path: "/api/ai/parse",
        handler: async (req, res) => {
          const settings = await readAiSettings();
          if (!settings.apiKey) {
            sendJson(res, 200, { ok: false, error: "Save your AI API key first." });
            return;
          }
          // Allow large docs (whole source files).
          const body = await readRequestBody(req, 1024 * 1024);
          let doc = "";
          try {
            doc = String((JSON.parse(body) as { doc?: unknown }).doc ?? "");
          } catch {
            sendJson(res, 400, { ok: false, error: "invalid JSON" });
            return;
          }
          if (!doc.trim()) {
            sendJson(res, 200, { ok: false, error: "The document is empty." });
            return;
          }
          const result = await parseSpecWithProvider({
            provider: settings.provider,
            apiKey: settings.apiKey,
            model: settings.model,
            baseUrl: settings.baseUrl,
            doc
          });
          if (result.ok) {
            sendJson(res, 200, { ok: true, spec: result.spec });
          } else {
            sendJson(res, 200, { ok: false, error: result.error });
          }
        }
      },
      {
        method: "POST",
        path: "/api/ai/evaluate",
        handler: async (req, res) => {
          const body = await readRequestBody(req, 1024 * 1024);
          let payload: { spec?: unknown; since?: string; until?: string };
          try {
            payload = JSON.parse(body) as { spec?: unknown; since?: string; until?: string };
          } catch {
            sendJson(res, 400, { ok: false, error: "invalid JSON" });
            return;
          }
          let spec;
          try {
            spec = parseCanonicalSpec(payload.spec);
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message.split("\n")[0] });
            return;
          }
          const events = this.opts.proxy.recentEvents({ since: payload.since, limit: 100_000 })
            .filter((e) => !payload.until || e.receivedAt <= payload.until);
          const evaluation = evaluateSpec(spec, events);
          sendJson(res, 200, { ok: true, evaluation, scannedEvents: events.length });
        }
      },
      {
        method: "POST",
        path: "/api/ai/report",
        handler: async (req, res) => {
          const url = new URL(req.url ?? "/", "http://localhost");
          const format = url.searchParams.get("format") === "csv" ? "csv" : "html";
          const body = await readRequestBody(req, 1024 * 1024);
          let payload: { spec?: unknown; since?: string; until?: string };
          try {
            payload = JSON.parse(body) as { spec?: unknown; since?: string; until?: string };
          } catch {
            sendText(res, "invalid JSON", 400);
            return;
          }
          let spec;
          try {
            spec = parseCanonicalSpec(payload.spec);
          } catch (err) {
            sendText(res, (err as Error).message.split("\n")[0] ?? "invalid spec", 400);
            return;
          }
          const events = this.opts.proxy.recentEvents({ since: payload.since, limit: 100_000 })
            .filter((e) => !payload.until || e.receivedAt <= payload.until);
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          if (format === "csv") {
            const csv = buildSpecCsv(spec, events);
            res.writeHead(200, {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": `attachment; filename="spec-report-${stamp}.csv"`
            });
            res.end(csv);
          } else {
            const html = buildSpecReportHtml(spec, events);
            res.writeHead(200, {
              "content-type": "text/html; charset=utf-8",
              "content-disposition": `attachment; filename="spec-report-${stamp}.html"`
            });
            res.end(html);
          }
        }
      },
      {
        path: "/api/live/events",
        handler: async (req, res) => {
          const url = new URL(req.url ?? "/", "http://localhost");
          const vendorsParam = url.searchParams.get("vendors");
          const vendors = vendorsParam
            ? (vendorsParam.split(",").map((v) => v.trim()).filter(Boolean) as Vendor[])
            : undefined;
          const after = url.searchParams.get("after");
          if (after !== null) {
            const page = this.opts.proxy.eventsAfter(Math.max(0, Number(after) || 0), vendors);
            sendJson(res, 200, { ...page, bufferSize: this.opts.proxy.liveBufferSize() });
            return;
          }
          const since = url.searchParams.get("since") ?? undefined;
          const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") ?? 200) || 200));
          const events = this.opts.proxy.recentEvents({ vendors, since, limit });
          sendJson(res, 200, { events, bufferSize: this.opts.proxy.liveBufferSize() });
        }
      },
      {
        method: "POST",
        path: "/api/live/clear",
        handler: async (_req, res) => {
          this.opts.proxy.clearLiveBuffer();
          sendJson(res, 200, { ok: true });
        }
      },
      {
        // Re-detect the LAN IP and update the address the phone uses to reach
        // the proxy / setup server. The IP is picked once at launch; if the
        // user switches Wi-Fi it goes stale and the phone silently stops
        // reaching the proxy. This lets the UI refresh it without restarting.
        method: "POST",
        path: "/api/network/refresh",
        handler: async (_req, res) => {
          const lan = pickPrimaryLanIp();
          if (!lan) {
            sendJson(res, 200, {
              ok: false,
              error: "No usable LAN IPv4 address found. Connect to Wi-Fi and try again.",
              lanIp: this.opts.lanIp,
              proxyHost: this.opts.proxyHost,
              proxyPort: this.opts.proxyPort
            });
            return;
          }
          const changed = lan.address !== this.opts.lanIp;
          this.opts.lanIp = lan.address;
          this.opts.proxyHost = lan.address;
          // Rebuild the cached page context so freshly rendered pages (and the
          // QR) use the new IP immediately.
          this.contextCache = buildContext(this.opts, await inspectCaCert());
          sendJson(res, 200, {
            ok: true,
            changed,
            lanIp: lan.address,
            proxyHost: lan.address,
            proxyPort: this.opts.proxyPort,
            iface: lan.iface,
            setupUrl: `http://${lan.address}:${this.opts.webPort}/setup/`
          });
        }
      },
      {
        path: "/api/live/sample.csv",
        handler: async (req, res) => {
          const url = new URL(req.url ?? "/", "http://localhost");
          const vendorsParam = url.searchParams.get("vendors");
          const vendors = vendorsParam
            ? (vendorsParam.split(",").map((v) => v.trim()).filter(Boolean) as Vendor[])
            : undefined;
          // For export we want EVERYTHING in the buffer of those vendors,
          // not just the top 200. Pass a high limit.
          const events = this.opts.proxy.recentEvents({ vendors, limit: 100_000 });
          const csv = buildSampleCsv(events);
          res.writeHead(200, {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="peek-events-${new Date()
              .toISOString()
              .replace(/[:.]/g, "-")}.csv"`
          });
          res.end(csv);
        }
      },
      { path: "/cert/mitmproxy-ca.cer", handler: async (_req, res) => this.serveCert(res) },
      { path: "/api/status", handler: async (_req, res) => sendJson(res, 200, await this.statusPayload()) },
      { method: "POST", path: "/api/test-connection", handler: async (_req, res) => sendJson(res, 200, await this.runTestConnection()) },
      { method: "POST", path: "/api/proxy/start", handler: async (_req, res) => {
          try {
            await this.opts.proxy.start();
            sendJson(res, 200, { ok: true, ...this.opts.proxy.status() });
          } catch (err) {
            // Surface a clear reason (e.g. mitmdump not installed) instead of a
            // silent failure that leaves the phone offline.
            sendJson(res, 200, { ok: false, error: (err as Error).message, ...this.opts.proxy.status() });
          }
        }
      },
      { method: "POST", path: "/api/proxy/analytics-only", handler: async (req, res) => {
          try {
            const body = JSON.parse((await readRequestBody(req)) || "{}") as { enabled?: unknown };
            const enabled = body.enabled === true;
            await this.opts.proxy.setAnalyticsOnly(enabled);
            await this.saveProxyMode();
            sendJson(res, 200, { ok: true, ...this.opts.proxy.status() });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message, ...this.opts.proxy.status() });
          }
        }
      },
      { method: "POST", path: "/api/proxy/watch-host", handler: async (req, res) => {
          try {
            const body = JSON.parse((await readRequestBody(req)) || "{}") as { host?: unknown; enabled?: unknown };
            const host = typeof body.host === "string" ? body.host.trim().toLowerCase() : "";
            if (!/^[a-z0-9.-]{1,253}$/.test(host)) {
              sendJson(res, 400, { ok: false, error: "invalid host" });
              return;
            }
            await this.opts.proxy.setWatchedHost(host, body.enabled !== false);
            await this.saveProxyMode();
            sendJson(res, 200, { ok: true, connections: this.opts.proxy.connections() });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message });
          }
        }
      },
      { method: "POST", path: "/api/proxy/stop", handler: async (_req, res) => {
          await this.opts.proxy.stop();
          sendJson(res, 200, this.opts.proxy.status());
        }
      },
      { path: "/api/adb/devices", handler: async (_req, res) => {
          const list = await this.device.listDevices().catch(() => []);
          sendJson(res, 200, list);
        }
      },
      { method: "POST", path: "/api/adb/set-proxy", handler: async (_req, res) => {
          try {
            const info = await this.device.ensureDevice();
            await this.device.setHttpProxy(info.serial, "10.0.2.2", this.opts.proxyPort);
            sendJson(res, 200, { ok: true, serial: info.serial });
          } catch (err) {
            sendJson(res, 400, { ok: false, error: (err as Error).message });
          }
        }
      },
      { method: "POST", path: "/api/android/firebase/start", handler: async (req, res) => {
          if (!this.opts.firebaseLogcat) {
            sendJson(res, 400, { ok: false, error: "Firebase logcat capture not available (adb missing?)." });
            return;
          }
          try {
            const body = await readRequestBody(req);
            let pkg = this.opts.androidPackageName ?? "";
            let serial: string | undefined;
            let discovery = false;
            try {
              const parsed = JSON.parse(body || "{}") as { packageName?: string; serial?: string; discovery?: boolean };
              if (typeof parsed.packageName === "string" && parsed.packageName.trim()) {
                pkg = parsed.packageName;
              }
              if (typeof parsed.serial === "string" && parsed.serial.trim()) {
                serial = parsed.serial.trim();
              }
              if (parsed.discovery === true) discovery = true;
            } catch {
              /* empty/invalid body — fall back to configured package */
            }
            pkg = pkg.trim();
            if (!pkg) {
              sendJson(res, 400, { ok: false, error: "packageName is required (the package name of the app you are testing)." });
              return;
            }
            await this.opts.firebaseLogcat.start(pkg, serial, discovery);
            sendJson(res, 200, { ok: true, ...this.opts.firebaseLogcat.status() });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message, ...this.opts.firebaseLogcat.status() });
          }
        }
      },
      { method: "POST", path: "/api/android/firebase/stop", handler: async (_req, res) => {
          if (!this.opts.firebaseLogcat) {
            sendJson(res, 200, { running: false });
            return;
          }
          await this.opts.firebaseLogcat.stop();
          sendJson(res, 200, this.opts.firebaseLogcat.status());
        }
      },
      { method: "POST", path: "/api/android/pair/start", handler: async (_req, res) => {
          if (!this.opts.adbPair) {
            sendJson(res, 400, { ok: false, error: "adb not found — QR pairing is unavailable." });
            return;
          }
          try {
            const { qrText, serviceName } = await this.opts.adbPair.begin();
            const qr = await renderQr(qrText);
            sendJson(res, 200, {
              ok: true,
              serviceName,
              qrText,
              qrDataUrl: qr.dataUrl,
              qrSvg: qr.svg,
              ...this.opts.adbPair.status()
            });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message });
          }
        }
      },
      { path: "/api/android/pair/status", handler: async (_req, res) => {
          sendJson(res, 200, this.opts.adbPair?.status() ?? { state: "idle", message: "" });
        }
      },
      { method: "POST", path: "/api/android/pair/stop", handler: async (_req, res) => {
          this.opts.adbPair?.stop();
          sendJson(res, 200, this.opts.adbPair?.status() ?? { state: "idle", message: "" });
        }
      },
      { method: "POST", path: "/api/android/connect", handler: async (req, res) => {
          // Manual fallback: connect to the IP:port shown on the phone's
          // Wireless debugging screen when mDNS auto-connect didn't fire.
          try {
            const body = await readRequestBody(req);
            let hostPort = "";
            try { hostPort = String((JSON.parse(body || "{}") as { hostPort?: string }).hostPort ?? "").trim(); } catch { /* ignore */ }
            if (!/^[\w.\-]+:\d+$/.test(hostPort)) {
              sendJson(res, 400, { ok: false, error: "Enter a valid IP:port (e.g. 192.168.1.50:37015)." });
              return;
            }
            const r = await this.device.connect(hostPort);
            sendJson(res, 200, { ok: r.ok, output: r.output });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message });
          }
        }
      },
      { method: "POST", path: "/api/android/install-cert", handler: async (req, res) => {
          // Install our CA into the device SYSTEM trust store (rooted devices).
          // This is what makes Adjust/Firebase HTTPS decryptable — those apps
          // ignore user-installed certs on Android 7+. Mirrors HTTP Toolkit.
          try {
            const body = await readRequestBody(req);
            let serial: string | undefined;
            try {
              serial = String((JSON.parse(body || "{}") as { serial?: string }).serial ?? "").trim() || undefined;
            } catch {
              /* empty body — auto-pick the single connected device */
            }
            const device = await this.device.ensureDevice(serial);
            const cert = await inspectCaCert();
            if (!cert.present) {
              sendJson(res, 200, {
                ok: false,
                error: "The CA certificate hasn't been generated yet. Open the setup page once, then try again."
              });
              return;
            }
            const pem = await readFile(cert.pemPath, "utf8");
            const hash = androidSystemCertHash(pem);
            const r = await this.device.installSystemCert(device.serial, cert.pemPath, hash);
            sendJson(res, 200, { serial: device.serial, hash, ...r });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message });
          }
        }
      },
      { path: "/api/android/logcat-scan", handler: async (req, res) => {
          try {
            const q = new URL(req.url ?? "", "http://localhost").searchParams;
            const serial = q.get("serial")?.trim() || (await this.device.ensureDevice()).serial;
            const scan = await this.device.scanLogcat(serial);
            sendJson(res, 200, { ok: true, serial, ...scan });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message });
          }
        }
      },
      { path: "/api/android/packages", handler: async (req, res) => {
          try {
            const q = new URL(req.url ?? "", "http://localhost").searchParams;
            const serial = q.get("serial")?.trim() || (await this.device.ensureDevice()).serial;
            const packages = await this.device.listPackages(serial, true);
            sendJson(res, 200, { ok: true, serial, packages });
          } catch (err) {
            sendJson(res, 200, { ok: false, error: (err as Error).message, packages: [] });
          }
        }
      }
    ]);
  }

  private async refreshedContext(): Promise<SetupContext> {
    const cert = await inspectCaCert();
    this.contextCache = buildContext(this.opts, cert);
    return this.contextCache;
  }

  private async serveCert(res: ServerResponse): Promise<void> {
    const info = await inspectCaCert();
    if (!info.present) {
      sendText(res, "CA certificate not generated yet. Restart Peek and try again.", 404);
      return;
    }
    const buf = await readFile(info.cerPath);
    res.writeHead(200, {
      "content-type": "application/x-x509-ca-cert",
      "content-disposition": `attachment; filename="peek-ca.cer"`,
      "content-length": String(buf.length)
    });
    res.end(buf);
  }

  /** Persist the UI's bank-mode + watched-host choices across restarts. */
  private async saveProxyMode(): Promise<void> {
    if (!this.opts.proxyModeFile) return;
    const status = this.opts.proxy.status();
    await writeFile(
      this.opts.proxyModeFile,
      JSON.stringify({ analyticsOnly: status.analyticsOnly, extraHosts: this.opts.proxy.extraHosts() }, null, 2),
      "utf8"
    );
  }

  private async statusPayload() {
    const cert = await inspectCaCert();
    const devices = await this.device.listDevices().catch(() => []);
    return {
      proxy: this.opts.proxy.status(),
      connections: this.opts.proxy.connections(),
      firebaseLogcat: this.opts.firebaseLogcat?.status() ?? { running: false, eventCount: 0 },
      cert: { present: cert.present, fingerprint: cert.sha1, sizeBytes: cert.sizeBytes },
      devices,
      setup: {
        lanIp: this.opts.lanIp,
        webPort: this.opts.webPort,
        proxyHost: this.opts.proxyHost,
        proxyPort: this.opts.proxyPort
      }
    };
  }

  private async runTestConnection() {
    const baseline = this.opts.proxy.status().capturedCount;
    const deadline = Date.now() + 10_000;
    let observed = baseline;
    while (Date.now() < deadline) {
      observed = this.opts.proxy.status().capturedCount;
      if (observed > baseline) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const status = this.opts.proxy.status();
    const cert = await inspectCaCert();

    const checks = [
      {
        id: "proxy",
        status: status.running ? "pass" : "fail",
        label: "Proxy running",
        detail: status.running ? `${status.host}:${status.port}` : "Start the proxy first."
      },
      {
        id: "cert",
        status: cert.present ? "pass" : "fail",
        label: "CA certificate generated",
        detail: cert.present ? cert.cerPath : "Not generated yet. Restart Peek and try again."
      },
      {
        id: "traffic",
        status: observed > baseline ? "pass" : "fail",
        label: "Traffic reaching the proxy",
        detail:
          observed > baseline
            ? `${observed - baseline} new request(s) within 10s`
            : "No new requests in 10s — check Wi-Fi proxy / network-security-config / cert trust."
      },
      {
        id: "vendor",
        status: status.lastEvent ? "pass" : "fail",
        label: "Vendor event recognized",
        detail: status.lastEvent
          ? `${status.lastEvent.vendor}.${status.lastEvent.event}`
          : "No Firebase / GA4 / Adjust events yet."
      }
    ];

    const failed = checks.filter((c) => c.status !== "pass").length;
    return {
      ready: failed === 0,
      missing: checks.filter((c) => c.status !== "pass").map((c) => c.label),
      checks
    };
  }
}

function buildContext(opts: SetupServerOptions, cert: CaCertInfo): SetupContext {
  const setupUrl = `http://${opts.lanIp}:${opts.webPort}/setup/`;
  const deepLinkUrl = `${opts.deepLinkScheme}://debug?proxyHost=${encodeURIComponent(
    opts.proxyHost
  )}&proxyPort=${opts.proxyPort}`;
  const caCertUrl = `http://${opts.lanIp}:${opts.webPort}/cert/mitmproxy-ca.cer`;
  return {
    lanIp: opts.lanIp,
    proxyHost: opts.proxyHost,
    proxyPort: opts.proxyPort,
    webPort: opts.webPort,
    setupUrl,
    deepLinkUrl,
    caCertUrl,
    certPresent: cert.present,
    certFingerprint: cert.sha1,
    androidPackageName: opts.androidPackageName
  };
}
