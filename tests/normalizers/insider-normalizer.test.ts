import { describe, it, expect } from "vitest";
import { normalizeInsider } from "../../src/normalizers/insider-normalizer.js";
import type { CapturedRequest } from "../../src/normalizers/normalized-event.js";

function req(url: string, body: unknown, extra: Partial<CapturedRequest> = {}): CapturedRequest {
  const host = new URL(url).host;
  return {
    capturedAt: "2026-05-20T12:00:00.000Z",
    method: "POST",
    url,
    host,
    path: new URL(url).pathname,
    headers: { "content-type": "application/json" },
    query: {},
    bodyBase64: Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8").toString("base64"),
    ...extra
  };
}

describe("normalizeInsider", () => {
  it("parses the Unified API users[].events[] shape with identity + revenue", () => {
    const body = {
      platform: "android",
      users: [
        {
          identifiers: { uuid: "insider-uuid-1", custom: { email: "a@b.com" } },
          gaid: "GAID-123",
          events: [
            {
              event_name: "purchase_action",
              timestamp: 1716206400,
              event_params: {
                amount: "199.90",
                currency: "TRY",
                product_id: "SKU-1",
                screen_name: "Checkout"
              }
            }
          ]
        }
      ]
    };
    const events = normalizeInsider(req("https://mobile.useinsider.com/mobile/event", body));
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.vendor).toBe("insider");
    expect(e.event).toBe("purchase_action");
    expect(e.params.product_id).toBe("SKU-1");
    expect(e.params.amount).toBe(199.9);
    expect(e.revenue).toEqual({ value: 199.9, currency: "TRY" });
    expect(e.user?.pseudoId).toBe("insider-uuid-1");
    expect(e.user?.advertisingId).toBe("GAID-123");
    expect(e.user?.id).toBe("a@b.com");
    expect(e.device?.platform).toBe("android");
  });

  it("parses a batched top-level events[] array", () => {
    const body = {
      uuid: "u-2",
      events: [
        { event_name: "session_start", event_params: { source: "push" } },
        { name: "product_detail_page_view", parameters: { product_id: "P-9" } }
      ]
    };
    const events = normalizeInsider(req("https://mobile.useinsider.com/mobile/event", body));
    expect(events).toHaveLength(2);
    expect(events[0]!.event).toBe("session_start");
    expect(events[0]!.params.source).toBe("push");
    expect(events[1]!.event).toBe("product_detail_page_view");
    expect(events[1]!.params.product_id).toBe("P-9");
    expect(events.every((e) => e.user?.pseudoId === "u-2")).toBe(true);
  });

  it("classifies template/content endpoints as config without parsing the body", () => {
    const events = normalizeInsider(
      req("https://mobile.useinsider.com/mobile/template/social_proof", { anything: true })
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("config:template");
    expect(events[0]!.params.kind).toBe("config");
  });

  it("treats inicontent asset hosts as config", () => {
    const events = normalizeInsider(req("https://st.inicontent.com/assets/banner.json", { x: 1 }));
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("config:content_asset");
  });

  it("falls back to a stub event when the body isn't JSON", () => {
    const events = normalizeInsider(req("https://mobile.useinsider.com/mobile/event", "not-json"));
    expect(events).toHaveLength(1);
    expect(events[0]!.params.decoded).toBe(false);
  });
});
