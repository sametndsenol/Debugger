import { describe, it, expect } from "vitest";
import { normalizeAmplitude } from "../../src/normalizers/amplitude-normalizer.js";
import type { CapturedRequest } from "../../src/normalizers/normalized-event.js";

function req(url: string, body: unknown, headers: Record<string, string> = { "content-type": "application/json" }): CapturedRequest {
  return {
    capturedAt: "2026-05-31T12:00:00.000Z",
    method: "POST",
    url,
    host: new URL(url).host,
    path: new URL(url).pathname,
    headers,
    query: {},
    bodyBase64: Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8").toString("base64")
  };
}

describe("normalizeAmplitude", () => {
  it("splits a batched HTTP V2 upload into one event per array element", () => {
    const body = {
      api_key: "abc",
      events: [
        {
          event_type: "view_item",
          user_id: "u-1",
          device_id: "dev-1",
          time: 1716206400000,
          platform: "iOS",
          device_model: "iPhone15,2",
          os_version: "17.4",
          event_properties: { item_id: "SKU-1", item_brand: "DeFacto" }
        },
        {
          event_type: "add_to_cart",
          user_id: "u-1",
          device_id: "dev-1",
          adid: "ADID-9",
          revenue: 199.9,
          event_properties: { currency: "TRY", item_id: "SKU-1" }
        }
      ]
    };
    const events = normalizeAmplitude(req("https://api2.amplitude.com/2/httpapi", body));
    expect(events).toHaveLength(2);

    expect(events[0]!.vendor).toBe("amplitude");
    expect(events[0]!.event).toBe("view_item");
    expect(events[0]!.params.item_id).toBe("SKU-1");
    expect(events[0]!.user?.id).toBe("u-1");
    expect(events[0]!.user?.pseudoId).toBe("dev-1");
    expect(events[0]!.device?.platform).toBe("ios");
    expect(events[0]!.device?.model).toBe("iPhone15,2");

    expect(events[1]!.event).toBe("add_to_cart");
    expect(events[1]!.user?.advertisingId).toBe("ADID-9");
    expect(events[1]!.revenue).toEqual({ value: 199.9, currency: "TRY" });
  });

  it("decodes the legacy form-encoded e= batch", () => {
    const evJson = JSON.stringify([
      { event_type: "session_start", device_id: "d", event_properties: {} },
      { event_type: "purchase", price: 50, quantity: 2, event_properties: { currency: "USD" } }
    ]);
    const form = "v=2&client=key&e=" + encodeURIComponent(evJson) + "&upload_time=123&checksum=x";
    const events = normalizeAmplitude(
      req("https://api.amplitude.com/", form, { "content-type": "application/x-www-form-urlencoded" })
    );
    expect(events).toHaveLength(2);
    expect(events[1]!.event).toBe("purchase");
    // price * quantity revenue fallback
    expect(events[1]!.revenue).toEqual({ value: 100, currency: "USD" });
  });

  it("lifts user_properties into a nested params key", () => {
    const body = { api_key: "k", events: [{ event_type: "login", user_properties: { plan: "pro" }, event_properties: { method: "Email" } }] };
    const events = normalizeAmplitude(req("https://api2.amplitude.com/2/httpapi", body));
    expect(events[0]!.params.method).toBe("Email");
    expect(events[0]!.params.user_properties).toEqual({ plan: "pro" });
  });

  it("emits a stub when the body cannot be parsed", () => {
    const events = normalizeAmplitude(
      req("https://api2.amplitude.com/2/httpapi", "not-json-not-form", { "content-type": "application/octet-stream" })
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.params.decoded).toBe(false);
  });
});
