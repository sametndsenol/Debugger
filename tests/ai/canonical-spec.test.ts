import { describe, it, expect } from "vitest";
import { parseCanonicalSpec } from "../../src/ai/canonical-spec.js";

describe("parseCanonicalSpec", () => {
  it("accepts a minimal valid spec and applies param defaults", () => {
    const spec = parseCanonicalSpec({
      app: "Defacto",
      events: [
        {
          event: "add_to_cart",
          vendor: "firebase",
          params: [
            { key: "item_brand", match: "fixed", equals: "DeFacto", scope: "item" },
            { key: "item_id", type: "string", scope: "item" },
            { key: "price", type: "number", scope: "item" }
          ],
          rules: [
            { op: "lte", left: "price", right: "item_initial_price", rightKind: "param", scope: "item" }
          ]
        }
      ]
    });
    expect(spec.events).toHaveLength(1);
    const p = spec.events[0]!.params;
    // required defaults to true, match defaults to dynamic, scope keeps given.
    expect(p[1]!.required).toBe(true);
    expect(p[1]!.match).toBe("dynamic");
    expect(p[0]!.equals).toBe("DeFacto");
    expect(spec.events[0]!.rules[0]!.op).toBe("lte");
  });

  it("rejects a spec with no events", () => {
    expect(() => parseCanonicalSpec({ events: [] })).toThrow(/shape/i);
  });

  it("rejects unknown param keys (strict)", () => {
    expect(() =>
      parseCanonicalSpec({ events: [{ event: "x", params: [{ key: "a", bogus: 1 }] }] })
    ).toThrow();
  });

  it("rejects an unknown vendor", () => {
    expect(() =>
      parseCanonicalSpec({ events: [{ event: "x", vendor: "segment", params: [] }] })
    ).toThrow();
  });

  it("tolerates null in optional fields (LLMs emit null instead of omitting)", () => {
    const spec = parseCanonicalSpec({
      app: null,
      notes: null,
      events: [
        {
          event: "purchase",
          vendor: null,
          description: null,
          params: [{ key: "value", type: "number", note: null, equals: null }],
          rules: [{ op: "ne", left: "item_list_id", right: "Case Dokümanında", note: null }]
        }
      ]
    });
    expect(spec.app).toBeUndefined();
    expect(spec.events[0]!.vendor).toBeUndefined();
    expect(spec.events[0]!.params[0]!.key).toBe("value");
    expect(spec.events[0]!.rules[0]!.op).toBe("ne");
  });
});
