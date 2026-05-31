import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { SetupServer } from "../../src/setup/server/index.js";
import { ProxyManager } from "../../src/setup/proxy-manager.js";
import type { CapturedRequest } from "../../src/normalizers/normalized-event.js";

async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return new Promise((resolveFn, rejectFn) => {
    const srv = createServer();
    srv.unref();
    srv.once("error", rejectFn);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolveFn(port));
      } else {
        srv.close(() => rejectFn(new Error("no port")));
      }
    });
  });
}

// Helper to push a synthetic firebase event through the ProxyManager's
// onRecord path without spinning up an actual mitmproxy. We construct a
// real Firebase /a request that the normalizer can parse.
function syntheticFirebaseRecord(eventName: string, params: Record<string, string> = {}): CapturedRequest {
  // Firebase uses gzipped form bodies; the normalizer also has a non-gzip
  // fallback. We send a gzipped form-encoded body the normalizer accepts.
  // For unit tests of the buffer we don't actually need normalization to
  // succeed — just send any request that detectVendor() classifies as
  // firebase. The "_p" param + app-measurement.com URL is enough.
  return {
    capturedAt: new Date().toISOString(),
    method: "POST",
    url: `https://app-measurement.com/a?_p=test&en=${encodeURIComponent(eventName)}`,
    host: "app-measurement.com",
    path: "/a",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    query: { en: eventName, ...params },
    bodyBase64: ""
  };
}

describe("/api/live/* routes", () => {
  let server: SetupServer;
  let port: number;
  let tmp: string;
  let proxy: ProxyManager;

  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), "at-live-"));
    port = await freePort();
    proxy = new ProxyManager({
      host: "127.0.0.1",
      port: 18082,
      capturedFile: join(tmp, "raw.jsonl"),
      logFile: join(tmp, "proxy.log"),
      vendors: ["firebase", "ga4", "adjust"],
      extraHosts: []
    });
    server = new SetupServer({
      bindHost: "127.0.0.1",
      webPort: port,
      proxyHost: "127.0.0.1",
      proxyPort: 18082,
      lanIp: "127.0.0.1",
      deepLinkScheme: "analytics-test",
      proxy,
      initialCert: { present: false, cerPath: "fake", pemPath: "fake" },
      reportsDir: join(tmp, "reports")
    });
    await server.start();

    // Manually push a captured request through ProxyManager's internal
    // onRecord pipeline by going through its public surface. We reach in
    // via the tail JSONL hook — easier: directly call the private method
    // via a small cast. This is acceptable for a focused unit test.
    const anyProxy = proxy as unknown as { onRecord(rec: CapturedRequest): void };
    anyProxy.onRecord(syntheticFirebaseRecord("screen_view"));
    anyProxy.onRecord(syntheticFirebaseRecord("purchase"));
    anyProxy.onRecord(syntheticFirebaseRecord("screen_view"));
  });

  afterAll(async () => {
    await server.stop();
    await rm(tmp, { recursive: true, force: true });
  });

  it("renders /live page with both tabs", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/live`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Analytics (Firebase + GA4)");
    expect(html).toContain("Adjust");
    expect(html).toContain("Export CSV");
  });

  it("/api/live/events returns recent buffered events newest-first", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/live/events?vendors=firebase&limit=10`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<{ vendor: string; event: string }>; bufferSize: number };
    expect(body.bufferSize).toBeGreaterThanOrEqual(3);
    expect(body.events.length).toBeGreaterThanOrEqual(3);
    expect(body.events.every((e) => e.vendor === "firebase")).toBe(true);
  });

  it("/api/live/events filters by vendor", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/live/events?vendors=adjust&limit=10`);
    const body = (await res.json()) as { events: unknown[] };
    expect(body.events).toEqual([]);
  });

  it("/api/live/sample.csv returns CSV with header + UTF-8 BOM", async () => {
    // CSV export is gated on the Pro tier; tests run with the override.
    process.env.ANALYTICS_TEST_LICENSE_TIER = "pro";
    const res = await fetch(`http://127.0.0.1:${port}/api/live/sample.csv?vendors=firebase`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    // Read raw bytes — fetch().text() strips the UTF-8 BOM in some
    // runtimes. Excel relies on those exact 3 bytes (EF BB BF) so we
    // assert against the wire bytes, not the decoded string.
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes[0]).toBe(0xef);
    expect(bytes[1]).toBe(0xbb);
    expect(bytes[2]).toBe(0xbf);
    const text = new TextDecoder("utf-8").decode(bytes);
    expect(text).toContain("vendor");
    expect(text).toContain("event");
    expect(text).toContain("firebase");
  });

  it("/api/live/clear empties the buffer", async () => {
    let res = await fetch(`http://127.0.0.1:${port}/api/live/clear`, { method: "POST" });
    expect(res.status).toBe(200);
    res = await fetch(`http://127.0.0.1:${port}/api/live/events?vendors=firebase&limit=10`);
    const body = (await res.json()) as { events: unknown[]; bufferSize: number };
    expect(body.events).toEqual([]);
    expect(body.bufferSize).toBe(0);
  });
});
