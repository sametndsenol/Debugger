import { describe, it, expect } from "vitest";
import { buildSampleCsv } from "../../src/setup/server/sample-csv.js";
import type { NormalizedEvent } from "../../src/normalizers/normalized-event.js";

function evt(partial: Partial<NormalizedEvent>): NormalizedEvent {
  return {
    id: "evt_" + Math.random().toString(36).slice(2, 8),
    vendor: "firebase",
    event: "screen_view",
    timestamp: "2026-05-20T12:00:00.000Z",
    receivedAt: "2026-05-20T12:00:00.000Z",
    params: {},
    raw: { method: "POST", url: "https://x", headers: {} },
    source: "proxy",
    ...partial
  };
}

describe("buildSampleCsv", () => {
  it("emits one row per unique vendor+event with header", () => {
    const csv = buildSampleCsv([
      evt({ vendor: "firebase", event: "screen_view", params: { screen: "home" } }),
      evt({ vendor: "firebase", event: "purchase", params: { value: 49.9 } }),
      // Duplicate name — should NOT add a row, just contribute its params.
      evt({ vendor: "firebase", event: "purchase", params: { currency: "TRY" } })
    ]);
    const lines = csv.replace(/﻿/, "").trim().split("\r\n");
    // 1 header + 2 rows.
    expect(lines.length).toBe(3);
    expect(lines[0]).toContain("vendor");
    expect(lines[0]).toContain("event");
    expect(lines[0]).toContain("screen");
    expect(lines[0]).toContain("value");
    expect(lines[0]).toContain("currency");
  });

  it("starts with UTF-8 BOM so Excel detects encoding", () => {
    const csv = buildSampleCsv([evt({})]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it("picks the FIRST occurrence as the sample (newest-first input)", () => {
    const csv = buildSampleCsv([
      evt({
        vendor: "ga4",
        event: "login",
        receivedAt: "2026-05-20T13:00:00.000Z",
        params: { method: "google" }
      }),
      evt({
        vendor: "ga4",
        event: "login",
        receivedAt: "2026-05-20T12:00:00.000Z",
        params: { method: "facebook" }
      })
    ]);
    // The first event listed is the "newest" — its method=google should win.
    expect(csv).toContain("google");
    expect(csv).not.toContain("facebook");
  });

  it("escapes commas, quotes, and newlines in cell values", () => {
    const csv = buildSampleCsv([
      evt({
        event: "weird,event",
        params: { a: 'has "quotes"', b: "line1\nline2" }
      })
    ]);
    expect(csv).toContain('"weird,event"');
    expect(csv).toContain('"has ""quotes"""');
    expect(csv).toContain('"line1\nline2"');
  });

  it("serializes object/array params as JSON in the cell", () => {
    const csv = buildSampleCsv([
      evt({
        event: "purchase",
        params: { items: [{ id: "sku-1", q: 2 }], coupon: { code: "X" } }
      })
    ]);
    expect(csv).toContain('"[{""id"":""sku-1"",""q"":2}]"');
    expect(csv).toContain('"{""code"":""X""}"');
  });

  it("handles empty input — header only", () => {
    const csv = buildSampleCsv([]);
    const lines = csv.replace(/﻿/, "").trim().split("\r\n");
    expect(lines.length).toBe(1);
    expect(lines[0]!.split(",")).toContain("vendor");
  });

  it("includes core columns (revenue, user, host, path) even when empty", () => {
    const csv = buildSampleCsv([evt({})]);
    const header = csv.replace(/﻿/, "").split("\r\n")[0]!;
    expect(header).toMatch(/user_id/);
    expect(header).toMatch(/revenue_value/);
    expect(header).toMatch(/revenue_currency/);
    expect(header).toMatch(/host/);
    expect(header).toMatch(/path/);
  });
});
