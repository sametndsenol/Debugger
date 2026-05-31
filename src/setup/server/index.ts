import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { buildRouter, sendHtml, sendJson, sendText, readRequestBody } from "./router.js";
import { renderPicker, renderAndroidPage, renderIosPage, type SetupContext } from "./pages.js";
import { renderHome } from "./pages-home.js";
import { renderLive } from "./pages-live.js";
import { renderLicense } from "./pages-license.js";
import { renderAi } from "./pages-ai.js";
import { buildSampleCsv } from "./sample-csv.js";
import { readAiSettings, writeAiSettings, publicAiSettings } from "../../ai/ai-settings.js";
import { parseSpecWithProvider } from "../../ai/spec-parser.js";
import { parseCanonicalSpec } from "../../ai/canonical-spec.js";
import { evaluateSpec } from "../../ai/spec-validator.js";
import { buildSpecCsv, buildSpecReportHtml } from "../../ai/spec-report.js";
import { readLicense, writeLicense, clearLicense, meetsTier } from "../../license/license-manager.js";
import type { Vendor } from "../../config/schema.js";
import type { ProxyManager } from "../proxy-manager.js";
import type { CaCertInfo } from "../ca-cert.js";
import { inspectCaCert } from "../ca-cert.js";
import { AndroidDeviceManager } from "../../device/android-device-manager.js";

export type SetupServerOptions = {
  bindHost: string;
  webPort: number;
  proxyHost: string;
  proxyPort: number;
  lanIp: string;
  deepLinkScheme: string;
  proxy: ProxyManager;
  initialCert: CaCertInfo;
  /** Absolute path to the run-output directory. Retained for callers that
   *  configure an output location; the server no longer serves report views. */
  reportsDir: string;
};

export class SetupServer {
  private server: Server | null = null;
  private readonly opts: SetupServerOptions;
  private readonly device: AndroidDeviceManager;
  private contextCache: SetupContext;

  constructor(opts: SetupServerOptions) {
    this.opts = opts;
    this.device = new AndroidDeviceManager();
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
    await new Promise<void>((resolveFn) => srv.close(() => resolveFn()));
  }

  private buildHandler() {
    return buildRouter([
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
          const lic = await readLicense();
          const settings = await readAiSettings();
          sendHtml(res, renderAi({ tier: lic.tier, settings: publicAiSettings(settings) }));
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
          sendJson(res, 200, { ok: true });
        }
      },
      {
        method: "POST",
        path: "/api/ai/parse",
        handler: async (req, res) => {
          const lic = await readLicense();
          if (!meetsTier(lic.tier, "ai")) {
            sendJson(res, 402, { ok: false, error: "AI spec doğrulama AI lisansı gerektirir." });
            return;
          }
          const settings = await readAiSettings();
          if (!settings.apiKey) {
            sendJson(res, 200, { ok: false, error: "Önce Anthropic API anahtarını kaydet." });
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
            sendJson(res, 200, { ok: false, error: "Boş döküman." });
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
          const lic = await readLicense();
          if (!meetsTier(lic.tier, "ai")) {
            sendJson(res, 402, { ok: false, error: "AI spec doğrulama AI lisansı gerektirir." });
            return;
          }
          const body = await readRequestBody(req, 1024 * 1024);
          let payload: { spec?: unknown; since?: string };
          try {
            payload = JSON.parse(body) as { spec?: unknown; since?: string };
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
          const events = this.opts.proxy.recentEvents({ since: payload.since, limit: 100_000 });
          const evaluation = evaluateSpec(spec, events);
          sendJson(res, 200, { ok: true, evaluation, scannedEvents: events.length });
        }
      },
      {
        method: "POST",
        path: "/api/ai/report",
        handler: async (req, res) => {
          const lic = await readLicense();
          if (!meetsTier(lic.tier, "ai")) {
            res.writeHead(402, { "content-type": "text/plain; charset=utf-8" });
            res.end("AI spec doğrulama AI lisansı gerektirir.");
            return;
          }
          const url = new URL(req.url ?? "/", "http://localhost");
          const format = url.searchParams.get("format") === "csv" ? "csv" : "html";
          const body = await readRequestBody(req, 1024 * 1024);
          let payload: { spec?: unknown; since?: string };
          try {
            payload = JSON.parse(body) as { spec?: unknown; since?: string };
          } catch {
            sendText(res, "invalid JSON", 400);
            return;
          }
          let spec;
          try {
            spec = parseCanonicalSpec(payload.spec);
          } catch (err) {
            sendText(res, (err as Error).message.split("\n")[0] ?? "geçersiz spec", 400);
            return;
          }
          const events = this.opts.proxy.recentEvents({ since: payload.since, limit: 100_000 });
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
        path: "/license",
        handler: async (req, res) => {
          const url = new URL(req.url ?? "/license", "http://localhost");
          const lic = await readLicense();
          sendHtml(res, renderLicense(lic, url.searchParams));
        }
      },
      {
        method: "POST",
        path: "/api/license",
        handler: async (req, res) => {
          const body = await readRequestBody(req);
          const form = new URLSearchParams(body);
          // Tier is NEVER chosen by the user — it comes from the signed key.
          // We only persist the key + email; readLicense derives the tier.
          try {
            await writeLicense({
              tier: "free",
              email: form.get("email") ?? undefined,
              key: (form.get("key") ?? "").trim() || undefined
            });
            this.redirect(res, "/license?ok=1");
          } catch (err) {
            this.redirect(res, "/license?err=" + encodeURIComponent((err as Error).message));
          }
        }
      },
      {
        method: "POST",
        path: "/api/license/clear",
        handler: async (_req, res) => {
          await clearLicense();
          this.redirect(res, "/license?ok=1");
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
        path: "/api/live/sample.csv",
        handler: async (req, res) => {
          const lic = await readLicense();
          if (!meetsTier(lic.tier, "pro")) {
            res.writeHead(402, { "content-type": "text/plain; charset=utf-8" });
            res.end("CSV export requires the Pro tier. Visit /license to unlock.");
            return;
          }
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
            "content-disposition": `attachment; filename="analytics-test-sample-${new Date()
              .toISOString()
              .replace(/[:.]/g, "-")}.csv"`
          });
          res.end(csv);
        }
      },
      {
        path: "/api/license",
        handler: async (_req, res) => {
          const lic = await readLicense();
          sendJson(res, 200, lic);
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
      sendText(res, "mitmproxy CA cert not generated yet — run `analytics-test setup android` once first.", 404);
      return;
    }
    const buf = await readFile(info.cerPath);
    res.writeHead(200, {
      "content-type": "application/x-x509-ca-cert",
      "content-disposition": `attachment; filename="mitmproxy-ca-cert.cer"`,
      "content-length": String(buf.length)
    });
    res.end(buf);
  }

  private async statusPayload() {
    const cert = await inspectCaCert();
    const devices = await this.device.listDevices().catch(() => []);
    return {
      proxy: this.opts.proxy.status(),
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
        detail: cert.present ? cert.cerPath : "Run `analytics-test setup` to auto-generate."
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

  private redirect(res: ServerResponse, location: string) {
    res.writeHead(302, { location });
    res.end();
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
    certFingerprint: cert.sha1
  };
}
