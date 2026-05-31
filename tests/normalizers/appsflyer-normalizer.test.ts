import { describe, it, expect } from "vitest";
import { normalizeAppsFlyer } from "../../src/normalizers/appsflyer-normalizer.js";

describe("normalizeAppsFlyer", () => {
  it("parses an /androidevent JSON body with stringified eventValue", () => {
    const body = {
      appsflyerKey: "abc123",
      app_id: "com.example.app",
      uid: "1700000000000-1234567890",
      advertisingId: "af-aid-xxxx",
      eventName: "af_purchase",
      eventValue: JSON.stringify({
        af_revenue: "199.99",
        af_currency: "TRY",
        af_content_id: "SKU-42"
      }),
      eventTime: "2026-05-20T12:00:00.000Z",
      lang: "tr-TR",
      model: "Pixel 6",
      brand: "Google",
      sdk: "660",
      af_events_api: "1"
    };

    const req = {
      capturedAt: "2026-05-20T12:00:01.000Z",
      method: "POST" as const,
      url: "https://app.api2.appsflyer.com/api/v6.16/androidevent?app_id=com.example.app",
      host: "app.api2.appsflyer.com",
      path: "/api/v6.16/androidevent",
      headers: { "content-type": "application/json" },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(body), "utf8").toString("base64")
    };

    const events = normalizeAppsFlyer(req);
    expect(events).toHaveLength(1);
    const e = events[0]!;

    expect(e.vendor).toBe("appsflyer");
    expect(e.event).toBe("af_purchase");
    expect(e.params.af_revenue).toBe(199.99);
    expect(e.params.af_currency).toBe("TRY");
    expect(e.params.af_content_id).toBe("SKU-42");
    expect(e.revenue).toEqual({ value: 199.99, currency: "TRY" });
    expect(e.user?.advertisingId).toBe("af-aid-xxxx");
    expect(e.user?.pseudoId).toBe("1700000000000-1234567890");
    expect(e.device?.platform).toBe("android");
  });

  it("infers iOS platform from /iosevent path and exposes idfa as advertisingId", () => {
    const body = {
      appsflyerKey: "abc123",
      uid: "1700-1234",
      idfa: "IDFA-XYZ",
      idfv: "IDFV-ABC",
      eventName: "af_content_view",
      eventValue: { af_content_type: "product" }
    };

    const req = {
      capturedAt: "2026-05-20T12:01:00.000Z",
      method: "POST" as const,
      url: "https://app.api3.appsflyer.com/api/v6.16/iosevent",
      host: "app.api3.appsflyer.com",
      path: "/api/v6.16/iosevent",
      headers: { "content-type": "application/json" },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(body), "utf8").toString("base64")
    };

    const events = normalizeAppsFlyer(req);
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.event).toBe("af_content_view");
    expect(e.device?.platform).toBe("ios");
    expect(e.user?.advertisingId).toBe("IDFA-XYZ");
    expect(e.user?.pseudoId).toBe("1700-1234");
    expect(e.params.af_content_type).toBe("product");
  });

  it("falls back to a path-derived event name when no eventName is in the body", () => {
    const body = { appsflyerKey: "x", uid: "u" };
    const req = {
      capturedAt: "2026-05-20T12:02:00.000Z",
      method: "POST" as const,
      url: "https://launches.appsflyer.com/api/v1/launch",
      host: "launches.appsflyer.com",
      path: "/api/v1/launch",
      headers: { "content-type": "application/json" },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(body), "utf8").toString("base64")
    };

    const events = normalizeAppsFlyer(req);
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("launch");
  });

  it("emits a stub event with body metadata when body isn't JSON", () => {
    const req = {
      capturedAt: "2026-05-20T12:03:00.000Z",
      method: "POST" as const,
      url: "https://gcdsdk.appsflyer.com/install_data/v3/com.example.app",
      host: "gcdsdk.appsflyer.com",
      path: "/install_data/v3/com.example.app",
      headers: { "content-type": "application/octet-stream" },
      query: {},
      bodyBase64: Buffer.from("not json", "utf8").toString("base64")
    };
    const events = normalizeAppsFlyer(req);
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("install_data");
    expect(events[0]!.params.decoded).toBe(false);
  });
});
