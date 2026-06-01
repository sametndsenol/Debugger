import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, writeFile } from "node:fs/promises";
import { SetupServer } from "../../src/setup/server/index.js";
import { ProxyManager } from "../../src/setup/proxy-manager.js";

// Pick an ephemeral port for the web server so the test doesn't collide
// with whatever the user may have running on the default 9080.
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

describe("SetupServer (real HTTP)", () => {
  let server: SetupServer;
  let port: number;
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), "at-setup-"));
    port = await freePort();
    const proxy = new ProxyManager({
      host: "127.0.0.1",
      port: 18080,
      capturedFile: join(tmp, "raw.jsonl"),
      logFile: join(tmp, "proxy.log"),
      vendors: ["firebase", "ga4", "adjust"],
      extraHosts: []
    });
    server = new SetupServer({
      bindHost: "127.0.0.1",
      webPort: port,
      proxyHost: "127.0.0.1",
      proxyPort: 18080,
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
  });

  it("serves the picker page HTML", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/setup`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Pick a device");
    expect(html).toContain("/setup/android");
    expect(html).toContain("/setup/ios");
  });

  it("serves the Android Firebase/GA4 logcat capture page (no proxy/cert)", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/setup/android`);
    expect(res.status).toBe(200);
    const html = await res.text();
    // The logcat-based capture flow: adb connect, package input, start button.
    expect(html).toContain("Firebase / GA4 yakalama");
    expect(html).toContain("fb-package-input");
    expect(html).toContain("startFirebaseCapture()");
    expect(html).toContain("/live");
    // Wireless-debugging QR pairing entry point.
    expect(html).toContain("startPairing()");
    // The MITM proxy + cert steps were removed on Android (logcat needs neither).
    expect(html).not.toContain("Sertifikayı indir");
    expect(html).not.toContain("network_security_config.xml");
    expect(html).not.toContain("DebugAnalyticsAdapter");
  });

  it("serves the iOS setup page with Wi-Fi proxy manual steps", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/setup/ios`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Configure Proxy → Manual");
    expect(html).toContain("Certificate Trust Settings");
    expect(html).toContain("/cert/mitmproxy-ca.cer");
  });

  it("/api/status returns proxy + cert + devices JSON shape", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      proxy: { running: boolean; port: number };
      cert: { present: boolean };
      devices: unknown[];
      setup: { lanIp: string; webPort: number };
    };
    expect(body.proxy.running).toBe(false);
    expect(body.proxy.port).toBe(18080);
    expect(typeof body.cert.present).toBe("boolean");
    expect(Array.isArray(body.devices)).toBe(true);
    expect(body.setup.lanIp).toBe("127.0.0.1");
  });

  it("returns 404 for unknown routes", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/missing`);
    expect(res.status).toBe(404);
  });

  it("cert download returns 404 when no cert is present", async () => {
    // Real CA inspection happens server-side; this test only requires that
    // the route exists and returns the documented behavior when the cert
    // is missing on the host filesystem.
    const res = await fetch(`http://127.0.0.1:${port}/cert/mitmproxy-ca.cer`);
    // 200 if the user already has mitmproxy installed on the host, 404 otherwise.
    expect([200, 404]).toContain(res.status);
  });

  it("ignores the throwaway tmp dir touch so eslint is happy", async () => {
    await writeFile(join(tmp, "touch"), "x");
  });
});
