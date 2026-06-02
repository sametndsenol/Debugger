import { describe, it, expect } from "vitest";
import { normalizeAdjust } from "../../src/normalizers/adjust-normalizer.js";
import { makeAdjustEventRequest } from "../fixtures/make-fixtures.js";

describe("normalizeAdjust", () => {
  it("extracts revenue, currency, token, callback_params from /event", () => {
    const events = normalizeAdjust(makeAdjustEventRequest());
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.vendor).toBe("adjust");
    expect(e.event).toBe("event:abc123");
    expect(e.params.token).toBe("abc123");
    expect(e.params.revenue).toBe(499.99);
    expect(e.params.currency).toBe("TRY");
    expect(e.params.order_id).toBe("ORD-123456");
    expect(e.revenue).toEqual({ value: 499.99, currency: "TRY" });
    expect(e.user?.advertisingId).toBe("adid-xyz");
  });

  it("labels session, install, sdk_click, attribution endpoints", () => {
    const base = {
      capturedAt: "2026-05-19T00:00:00.000Z",
      method: "POST" as const,
      headers: {},
      query: {},
      bodyBase64: Buffer.from("app_token=t&environment=sandbox", "utf8").toString("base64")
    };
    const cases: Array<[string, string]> = [
      ["https://app.adjust.com/session", "session"],
      ["https://app.adjust.com/install", "install"],
      ["https://app.adjust.com/sdk_click", "sdk_click"],
      ["https://app.adjust.com/attribution", "attribution"]
    ];
    for (const [url, expected] of cases) {
      const path = new URL(url).pathname;
      const e = normalizeAdjust({ ...base, url, host: "app.adjust.com", path })[0]!;
      expect(e.event).toBe(expected);
    }
  });

  it("merges query-string params (the /attribution payload lives there)", () => {
    const e = normalizeAdjust({
      capturedAt: "2026-06-02T00:00:00.000Z",
      method: "GET",
      url: "https://app.adjust.com/attribution?app_token=abc&gps_adid=dev-1&event_token=tok9",
      host: "app.adjust.com",
      path: "/attribution",
      headers: {},
      query: { app_token: "abc", gps_adid: "dev-1", event_token: "tok9" }
    })[0]!;
    expect(e.event).toBe("attribution");
    expect(e.params.app_token).toBe("abc");
    expect(e.params.gps_adid).toBe("dev-1");
  });

  it("parses the attribution result from the response body", () => {
    const responseJson = JSON.stringify({
      attribution: {
        tracker_token: "tk1",
        tracker_name: "Instagram::Summer::Bermuda::Banner",
        network: "Instagram",
        campaign: "Summer",
        adgroup: "Bermuda",
        creative: "Banner"
      }
    });
    const e = normalizeAdjust({
      capturedAt: "2026-06-02T00:00:00.000Z",
      method: "GET",
      url: "https://app.adjust.com/attribution?app_token=abc",
      host: "app.adjust.com",
      path: "/attribution",
      headers: {},
      query: { app_token: "abc" },
      responseBodyBase64: Buffer.from(responseJson, "utf8").toString("base64")
    })[0]!;
    expect(e.params.network).toBe("Instagram");
    expect(e.params.campaign).toBe("Summer");
    expect(e.params.adgroup).toBe("Bermuda");
    expect(e.params.creative).toBe("Banner");
    expect(e.params.tracker_name).toBe("Instagram::Summer::Bermuda::Banner");
    expect(e.params.attribution).toMatchObject({ network: "Instagram" });
  });

  it("lifts missing headline fields as null when attribution is partial", () => {
    const e = normalizeAdjust({
      capturedAt: "2026-06-02T00:00:00.000Z",
      method: "GET",
      url: "https://app.adjust.com/attribution",
      host: "app.adjust.com",
      path: "/attribution",
      headers: {},
      query: {},
      responseBodyBase64: Buffer.from(
        JSON.stringify({ attribution: { network: "Organic" } }),
        "utf8"
      ).toString("base64")
    })[0]!;
    expect(e.params.network).toBe("Organic");
    expect(e.params.campaign).toBeNull();
    expect(e.params.adgroup).toBeNull();
  });

  it("keeps a plain ack response under _response without null-padding", () => {
    const e = normalizeAdjust({
      capturedAt: "2026-06-02T00:00:00.000Z",
      method: "POST",
      url: "https://app.adjust.com/event",
      host: "app.adjust.com",
      path: "/event",
      headers: {},
      query: {},
      bodyBase64: Buffer.from("event_token=tok", "utf8").toString("base64"),
      responseBodyBase64: Buffer.from(JSON.stringify({ status: "OK" }), "utf8").toString("base64")
    })[0]!;
    expect(e.params._response).toMatchObject({ status: "OK" });
    expect(e.params.campaign).toBeUndefined();
  });
});
