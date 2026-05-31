import { describe, it, expect } from "vitest";
import { buildSpecCsv, buildSpecReportHtml } from "../../src/ai/spec-report.js";
import { parseCanonicalSpec } from "../../src/ai/canonical-spec.js";
import type { NormalizedEvent } from "../../src/normalizers/normalized-event.js";

function evt(event: string, params: Record<string, unknown>, id?: string): NormalizedEvent {
  return {
    id: id ?? Math.random().toString(36).slice(2),
    vendor: "firebase",
    event,
    timestamp: "2026-05-31T12:00:00.000Z",
    receivedAt: "2026-05-31T12:00:00.000Z",
    params,
    raw: { method: "POST", url: "https://app-measurement.com/a", headers: {} },
    source: "proxy"
  };
}

const SPEC = parseCanonicalSpec({
  app: "Defacto",
  events: [
    {
      event: "add_to_cart",
      vendor: "firebase",
      params: [
        { key: "currency", type: "string", required: true, match: "dynamic", scope: "event" },
        { key: "item_id", type: "string", required: true, match: "dynamic", scope: "item" },
        { key: "item_brand", type: "string", required: true, match: "fixed", equals: "DeFacto", scope: "item" },
        { key: "price", type: "number", required: true, match: "dynamic", scope: "item" }
      ],
      rules: []
    },
    { event: "purchase", vendor: "firebase", params: [{ key: "transaction_id", type: "string", required: true, match: "dynamic", scope: "event" }], rules: [] }
  ]
});

describe("buildSpecCsv", () => {
  it("explodes items into one row per item with status + spec'd param columns", () => {
    const events = [
      evt("add_to_cart", {
        currency: "TRY",
        items: [
          { item_id: "A1", item_brand: "DeFacto", price: 100 },
          { item_id: "A2", item_brand: "Wrong", price: 200 }
        ]
      })
    ];
    const csv = buildSpecCsv(SPEC, events);
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    const header = lines[0]!;
    expect(header).toContain("status");
    expect(header).toContain("failed_checks");
    expect(header).toContain("item_id");
    expect(header).toContain("item_brand");

    // Two item rows for the single add_to_cart occurrence.
    const addRows = lines.filter((l) => l.startsWith("add_to_cart,"));
    expect(addRows).toHaveLength(2);
    // First item passes, second fails the fixed brand check.
    expect(addRows[0]).toContain("pass");
    expect(addRows[1]).toContain("fail");
    expect(addRows[1]).toContain("item_brand");
  });

  it("emits a missing row for a spec event that never fired", () => {
    const csv = buildSpecCsv(SPEC, [evt("add_to_cart", { currency: "TRY", items: [{ item_id: "A", item_brand: "DeFacto", price: 1 }] })]);
    const lines = csv.split("\r\n");
    expect(lines.some((l) => l.startsWith("purchase,") && l.includes("missing"))).toBe(true);
  });

  it("starts with a UTF-8 BOM for Excel", () => {
    const csv = buildSpecCsv(SPEC, []);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });
});

describe("buildSpecReportHtml", () => {
  it("produces a self-contained HTML doc with summary, per-event status and payload evidence", () => {
    const html = buildSpecReportHtml(SPEC, [
      evt("add_to_cart", { currency: "TRY", items: [{ item_id: "A1", item_brand: "Wrong", price: 100 }] }, "e1")
    ]);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).not.toContain("http://"); // no external CDN/resources
    expect(html).toContain("Defacto");
    expect(html).toContain("add_to_cart");
    expect(html).toContain("hatalı"); // brand mismatch -> failed
    expect(html).toContain("ham payload"); // evidence section
    expect(html).toContain("item_brand"); // the failing check is named
    expect(html).toContain("purchase"); // missing event still listed
  });
});
