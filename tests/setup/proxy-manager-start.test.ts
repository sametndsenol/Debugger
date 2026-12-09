import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";

// Fake runner: start() fails while `failStart` is true, succeeds otherwise.
const state = vi.hoisted(() => ({ failStart: true, starts: 0, stops: 0 }));

vi.mock("../../src/proxy/mitmproxy-runner.js", () => ({
  MitmproxyRunner: class {
    async start(): Promise<void> {
      state.starts++;
      if (state.failStart) throw new Error("mitmdump bulunamadı (test)");
    }
    async stop(): Promise<void> {
      state.stops++;
    }
  }
}));

const { ProxyManager } = await import("../../src/setup/proxy-manager.js");

describe("ProxyManager.start failure handling", () => {
  let dir: string;

  beforeEach(async () => {
    state.failStart = true;
    state.starts = 0;
    state.stops = 0;
    dir = await mkdtemp(join(tmpdir(), "proxy-mgr-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function manager() {
    return new ProxyManager({
      host: "127.0.0.1",
      port: 2000,
      capturedFile: join(dir, "raw.jsonl"),
      logFile: join(dir, "mitm.log"),
      vendors: ["firebase"],
      extraHosts: []
    });
  }

  it("does not report running after a failed start", async () => {
    const pm = manager();
    await expect(pm.start()).rejects.toThrow("mitmdump bulunamadı");
    expect(pm.status().running).toBe(false);
    expect(pm.status().uptimeMs).toBe(0);
    expect(state.stops).toBe(1); // half-started runner is cleaned up
  });

  it("retries for real after a failed start instead of silently succeeding", async () => {
    const pm = manager();
    await expect(pm.start()).rejects.toThrow();
    // Second attempt must actually run start() again and surface the error.
    await expect(pm.start()).rejects.toThrow();
    expect(state.starts).toBe(2);

    // Once the cause is fixed, a retry succeeds and reports running.
    state.failStart = false;
    await pm.start();
    expect(state.starts).toBe(3);
    expect(pm.status().running).toBe(true);
    await pm.stop();
    expect(pm.status().running).toBe(false);
  });
});
