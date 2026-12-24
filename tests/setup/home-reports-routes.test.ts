import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { SetupServer } from "../../src/setup/server/index.js";
import { ProxyManager } from "../../src/setup/proxy-manager.js";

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

// The Reports feature was removed (it only surfaced CLI `run` output, which
// the live-capture workflow never produces). These tests pin that removal:
// the home page no longer advertises reports and the /reports routes are gone.
describe("home routes (reports removed)", () => {
  let server: SetupServer;
  let port: number;
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), "at-home-"));
    port = await freePort();
    const proxy = new ProxyManager({
      host: "127.0.0.1",
      port: 18081,
      capturedFile: join(tmp, "raw.jsonl"),
      logFile: join(tmp, "proxy.log"),
      vendors: ["firebase", "ga4", "adjust"],
      extraHosts: []
    });
    server = new SetupServer({
      bindHost: "127.0.0.1",
      webPort: port,
      proxyHost: "127.0.0.1",
      proxyPort: 18081,
      lanIp: "127.0.0.1",
      deepLinkScheme: "analytics-test",
      proxy,
      initialCert: { present: false, cerPath: "fake.cer", pemPath: "fake.pem" },
      reportsDir: join(tmp, "reports")
    });
    await server.start();
  });

  afterAll(async () => {
    await server.stop();
    await rm(tmp, { recursive: true, force: true });
  });

  it("home page renders without any reports section", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("See the analytics events your app sends");
    expect(html).toContain("/setup");
    expect(html).toContain("/live");
    expect(html).not.toContain("Recent Test Runs");
    expect(html).not.toContain("/reports");
  });

  it("nav no longer links to /reports", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    const html = await res.text();
    expect(html).not.toContain('href="/reports"');
  });

  it("the removed /reports route 404s", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/reports`);
    expect(res.status).toBe(404);
  });

  it("the removed /api/reports route 404s", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/reports`);
    expect(res.status).toBe(404);
  });
});
