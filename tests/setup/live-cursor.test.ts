import { describe, expect, it } from "vitest";
import { ProxyManager } from "../../src/setup/proxy-manager.js";
import { normalizeRequest } from "../../src/normalizers/normalize.js";
import { renderLive } from "../../src/setup/server/pages-live.js";
import type { CapturedRequest, NormalizedEvent } from "../../src/normalizers/normalized-event.js";

const mk = (id: string, vendor: NormalizedEvent["vendor"], at: string) =>
  ({ id, vendor, event: id, timestamp: at, receivedAt: at, params: {}, raw: {}, source: "proxy" }) as unknown as NormalizedEvent;
const pm = () => new ProxyManager({ host: "127.0.0.1", port: 1, capturedFile: "/tmp/x", logFile: "/tmp/y", vendors: [], extraHosts: [] } as never);

describe("live cursor", () => {
  it("never skips bursts, equal timestamps or late events", () => {
    const p = pm();
    const t = "2026-12-24T10:00:00.000Z";
    p.ingestEvent(mk("a", "adjust", t));
    const first = p.eventsAfter(0);
    expect(first.events.map((e) => e.id)).toEqual(["a"]);
    for (let i = 0; i < 700; i++) p.ingestEvent(mk("b" + i, "adjust", t));
    p.ingestEvent(mk("late", "adjust", "2026-12-24T09:00:00.000Z"));
    p.ingestEvent(mk("other", "ga4", t));
    const next = p.eventsAfter(first.cursor, ["adjust"]);
    expect(next.events).toHaveLength(701);
    expect(next.events[0]!.id).toBe("late");
    expect(p.eventsAfter(next.cursor).events).toEqual([]);
  });

  it("starts over for an unknown cursor and survives a clear", () => {
    const p = pm();
    p.ingestEvent(mk("a", "adjust", "2026-12-24T10:00:00.000Z"));
    expect(p.eventsAfter(999)).toMatchObject({ reset: true, cursor: 1 });
    p.clearLiveBuffer();
    p.ingestEvent(mk("b", "adjust", "2026-12-24T10:00:01.000Z"));
    expect(p.eventsAfter(1).events.map((e) => e.id)).toEqual(["b"]);
  });
});

describe("live page", () => {
  it("escapes captured markup in highlighted JSON", () => {
    const src = renderLive().match(/function highlightJson[\s\S]*?\n}\n/)![0];
    const highlight = new Function(src + "; return highlightJson;")() as (v: unknown) => string;
    const html = highlight({ "<k>": '<img src=x onerror="x()"> & "q"', n: 1 });
    expect(html).not.toMatch(/<(img|k)/);
    expect(html).toContain("&lt;img");
    expect(html).toContain('<span class="hl-number">1</span>');
  });
});

describe("ga4 items", () => {
  it("parses pr1, pr2 product strings", () => {
    const [e] = normalizeRequest({
      capturedAt: "2026-12-24T10:00:00.000Z", method: "POST", url: "https://www.google-analytics.com/g/collect",
      host: "www.google-analytics.com", path: "/g/collect", headers: {},
      query: { en: "purchase", pr2: "idB2~pr5.5", pr1: "idA1~nmShirt~pr100~qt2~k0color~v0red" }
    } as CapturedRequest);
    expect(e!.params.items).toEqual([
      { item_id: "A1", item_name: "Shirt", price: 100, quantity: 2, color: "red" },
      { item_id: "B2", price: 5.5 }
    ]);
  });
});
