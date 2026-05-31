import { describe, it, expect } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buildRouter, sendJson, sendHtml, readJsonBody } from "../../src/setup/server/router.js";

describe("buildRouter", () => {
  it("dispatches GET routes by path and returns 404 for unknown routes", async () => {
    const handler = buildRouter([
      { path: "/foo", handler: (_req, res) => sendHtml(res, "<b>foo</b>") },
      { path: /^\/bar\/(\d+)$/, handler: (_req, res) => sendJson(res, 200, { ok: true }) }
    ]);
    const srv = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const { port } = srv.address() as AddressInfo;

    const fooRes = await fetch(`http://127.0.0.1:${port}/foo`);
    expect(fooRes.status).toBe(200);
    expect(await fooRes.text()).toBe("<b>foo</b>");

    const barRes = await fetch(`http://127.0.0.1:${port}/bar/42`);
    expect(barRes.status).toBe(200);
    expect(await barRes.json()).toEqual({ ok: true });

    const missing = await fetch(`http://127.0.0.1:${port}/nope`);
    expect(missing.status).toBe(404);

    await new Promise<void>((r) => srv.close(() => r()));
  });

  it("returns 500 with the error message when a handler throws", async () => {
    const handler = buildRouter([
      {
        path: "/boom",
        handler: () => {
          throw new Error("kaboom");
        }
      }
    ]);
    const srv = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const { port } = srv.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/boom`);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect((body as { error: string }).error).toBe("kaboom");
    await new Promise<void>((r) => srv.close(() => r()));
  });

  it("reads JSON POST bodies via readJsonBody", async () => {
    const handler = buildRouter([
      {
        method: "POST",
        path: "/echo",
        handler: async (req, res) => {
          const body = await readJsonBody<{ x: number }>(req);
          sendJson(res, 200, { received: body });
        }
      }
    ]);
    const srv = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const { port } = srv.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ x: 7 })
    });
    expect(await res.json()).toEqual({ received: { x: 7 } });
    await new Promise<void>((r) => srv.close(() => r()));
  });
});
