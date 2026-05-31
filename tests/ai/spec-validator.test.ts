import { describe, it, expect } from "vitest";
import { evaluateSpec } from "../../src/ai/spec-validator.js";
import { parseCanonicalSpec } from "../../src/ai/canonical-spec.js";
import type { NormalizedEvent } from "../../src/normalizers/normalized-event.js";

function evt(event: string, params: Record<string, unknown>): NormalizedEvent {
  return {
    id: Math.random().toString(36).slice(2),
    vendor: "firebase",
    event,
    timestamp: "2026-05-31T12:00:00.000Z",
    receivedAt: "2026-05-31T12:00:00.000Z",
    params,
    raw: { method: "POST", url: "https://app-measurement.com/a", headers: {} },
    source: "proxy"
  };
}

// A spec modeled on the real Defacto add_to_cart case doc: mostly item-scope,
// brand fixed, price dynamic, price<=initial_price, list_id must not leak the
// placeholder.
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
        { key: "price", type: "number", required: true, match: "dynamic", scope: "item" },
        { key: "item_initial_price", type: "number", required: true, match: "dynamic", scope: "item" },
        { key: "quantity", type: "integer", required: true, match: "dynamic", scope: "item" },
        { key: "item_list_id", type: "string", required: true, match: "dynamic", scope: "item" }
      ],
      rules: [
        { op: "lte", left: "price", right: "item_initial_price", rightKind: "param", scope: "item" },
        { op: "ne", left: "item_list_id", right: "Case Dokümanında", rightKind: "literal", scope: "item" }
      ]
    }
  ]
});

function goodItem(over: Record<string, unknown> = {}) {
  return {
    item_id: "F5566AX25WNGR476",
    item_brand: "DeFacto",
    price: 4000,
    item_initial_price: 4500,
    quantity: 1,
    item_list_id: "home_carousel",
    ...over
  };
}

describe("evaluateSpec", () => {
  it("passes a fully correct add_to_cart", () => {
    const e = evaluateSpec(SPEC, [evt("add_to_cart", { currency: "TRY", items: [goodItem()] })]);
    expect(e.results[0]!.status).toBe("pass");
    expect(e.coverage).toEqual({ specced: 1, fired: 1 });
    expect(e.totals.passed).toBe(1);
  });

  it("marks an event that never fired as missing (not fail)", () => {
    const e = evaluateSpec(SPEC, [evt("screen_view", {})]);
    expect(e.results[0]!.status).toBe("missing");
    expect(e.results[0]!.firedCount).toBe(0);
    expect(e.totals.missing).toBe(1);
  });

  it("flags the fixed brand mismatch but ignores dynamic value differences", () => {
    const e = evaluateSpec(SPEC, [
      evt("add_to_cart", { currency: "TRY", items: [goodItem({ item_brand: "Acme", item_id: "DIFFERENT", price: 99 })] })
    ]);
    const checks = e.results[0]!.occurrences[0]!.failedChecks;
    // brand is fixed -> fails; item_id/price are dynamic -> different values are fine.
    expect(checks.some((c) => c.key === "item_brand" && c.rule === "equals")).toBe(true);
    expect(checks.some((c) => c.key === "item_id")).toBe(false);
    expect(checks.some((c) => c.key === "price" && c.rule === "type")).toBe(false);
  });

  it("flags a wrong type (quantity as string) and a missing required item param", () => {
    const item = goodItem({ quantity: "1" });
    delete (item as Record<string, unknown>).item_list_id;
    const e = evaluateSpec(SPEC, [evt("add_to_cart", { currency: "TRY", items: [item] })]);
    const checks = e.results[0]!.occurrences[0]!.failedChecks;
    expect(checks.some((c) => c.key === "quantity" && c.rule === "type")).toBe(true);
    expect(checks.some((c) => c.key === "item_list_id" && c.rule === "required")).toBe(true);
  });

  it("enforces the price <= item_initial_price semantic rule", () => {
    const e = evaluateSpec(SPEC, [
      evt("add_to_cart", { currency: "TRY", items: [goodItem({ price: 5000, item_initial_price: 4500 })] })
    ]);
    const checks = e.results[0]!.occurrences[0]!.failedChecks;
    expect(checks.some((c) => c.key === "price" && c.rule === "lte")).toBe(true);
  });

  it("flags a leaked placeholder via the ne rule", () => {
    const e = evaluateSpec(SPEC, [
      evt("add_to_cart", { currency: "TRY", items: [goodItem({ item_list_id: "Case Dokümanında" })] })
    ]);
    const checks = e.results[0]!.occurrences[0]!.failedChecks;
    expect(checks.some((c) => c.key === "item_list_id" && c.rule === "ne")).toBe(true);
  });

  it("fails when items[] is missing entirely", () => {
    const e = evaluateSpec(SPEC, [evt("add_to_cart", { currency: "TRY" })]);
    const checks = e.results[0]!.occurrences[0]!.failedChecks;
    expect(checks.some((c) => c.key === "items" && c.rule === "required")).toBe(true);
    expect(e.results[0]!.status).toBe("fail");
  });

  it("validates every occurrence (one bad product among several => fail)", () => {
    const e = evaluateSpec(SPEC, [
      evt("add_to_cart", { currency: "TRY", items: [goodItem()] }),
      evt("add_to_cart", { currency: "TRY", items: [goodItem({ item_brand: "Wrong" })] })
    ]);
    expect(e.results[0]!.firedCount).toBe(2);
    expect(e.results[0]!.status).toBe("fail");
  });

  it("respects vendor scoping in the spec", () => {
    const e = evaluateSpec(SPEC, [
      { ...evt("add_to_cart", { currency: "TRY", items: [goodItem()] }), vendor: "ga4" }
    ]);
    // spec event targets firebase, captured was ga4 -> not a candidate -> missing
    expect(e.results[0]!.status).toBe("missing");
  });
});
