import { describe, it, expect } from "vitest";
import { normalizeFacebook } from "../../src/normalizers/facebook-normalizer.js";

describe("normalizeFacebook", () => {
  it("extracts custom events, user identifiers, device info, and revenue from form-urlencoded body", () => {
    const customEvents = [
      {
        _eventName: "fb_mobile_purchase",
        _valueToSum: 19.99,
        fb_currency: "TRY",
        item_id: "prod-100"
      },
      {
        _eventName: "fb_mobile_content_view",
        content_type: "product"
      }
    ];

    const body =
      "event=CUSTOM_APP_EVENTS" +
      "&custom_events=" + encodeURIComponent(JSON.stringify(customEvents)) +
      "&advertiser_id=fb-advertiser-123" +
      "&anon_id=fb-anon-456" +
      "&extinfo=" + encodeURIComponent(JSON.stringify(["a2", "com.example.app", "1.0"]));

    const req = {
      capturedAt: "2026-05-20T12:00:00.000Z",
      method: "POST" as const,
      url: "https://graph.facebook.com/v14.0/1234567890/activities",
      host: "graph.facebook.com",
      path: "/v14.0/1234567890/activities",
      headers: {
        "content-type": "application/x-www-form-urlencoded"
      },
      query: {},
      bodyBase64: Buffer.from(body, "utf8").toString("base64")
    };

    const events = normalizeFacebook(req);
    expect(events).toHaveLength(2);

    const e0 = events[0]!;
    expect(e0.vendor).toBe("facebook");
    expect(e0.event).toBe("fb_mobile_purchase");
    expect(e0.params.item_id).toBe("prod-100");
    expect(e0.revenue).toEqual({ value: 19.99, currency: "TRY" });
    expect(e0.user).toEqual({
      advertisingId: "fb-advertiser-123",
      pseudoId: "fb-anon-456"
    });
    expect(e0.device?.platform).toBe("android");

    const e1 = events[1]!;
    expect(e1.vendor).toBe("facebook");
    expect(e1.event).toBe("fb_mobile_content_view");
    expect(e1.params.content_type).toBe("product");
    expect(e1.revenue).toBeUndefined();
    expect(e1.user?.advertisingId).toBe("fb-advertiser-123");
    expect(e1.device?.platform).toBe("android");
  });

  it("extracts custom events from raw JSON body", () => {
    const payload = {
      event: "CUSTOM_APP_EVENTS",
      custom_events: [
        {
          _eventName: "AddToCart",
          _valueToSum: "9.99",
          currency: "USD",
          quantity: 2
        }
      ],
      advertiser_id: "adv-id-json"
    };

    const req = {
      capturedAt: "2026-05-20T12:01:00.000Z",
      method: "POST" as const,
      url: "https://graph.facebook.com/v14.0/1234567890/events",
      host: "graph.facebook.com",
      path: "/v14.0/1234567890/events",
      headers: {
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X)"
      },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
    };

    const events = normalizeFacebook(req);
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.vendor).toBe("facebook");
    expect(e.event).toBe("AddToCart");
    expect(e.params.quantity).toBe(2);
    expect(e.revenue).toEqual({ value: 9.99, currency: "USD" });
    expect(e.user?.advertisingId).toBe("adv-id-json");
    expect(e.device?.platform).toBe("ios");
  });

  it("falls back to single event when custom_events is missing", () => {
    const payload = {
      event: "CUSTOM_APP_EVENTS",
      advertiser_id: "adv-id-fallback",
      foo: "bar"
    };

    const req = {
      capturedAt: "2026-05-20T12:02:00.000Z",
      method: "POST" as const,
      url: "https://graph.facebook.com/v14.0/1234567890/activities",
      host: "graph.facebook.com",
      path: "/v14.0/1234567890/activities",
      headers: {
        "content-type": "application/json"
      },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
    };

    const events = normalizeFacebook(req);
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.event).toBe("CUSTOM_APP_EVENTS");
    expect(e.params.foo).toBe("bar");
    expect(e.user?.advertisingId).toBe("adv-id-fallback");
  });

  it("classifies SDK config endpoints (model_asset, skadnetwork…) without trying to parse the body", () => {
    const cases = [
      { path: "/v17.0/1234/ios_skadnetwork_conversion_config", expected: "config:skadnetwork_conversion" },
      { path: "/v17.0/1234/server_domain_infos",               expected: "config:server_domain_infos" },
      { path: "/v17.0/1234/model_asset",                       expected: "config:model_asset" },
      { path: "/v17.0/",                                       expected: "config:probe_version" },
      { path: "/v17.0/1214364280593764/",                      expected: "config:probe_app_id" }
    ];
    for (const { path, expected } of cases) {
      const req = {
        capturedAt: "2026-05-21T20:00:00.000Z",
        method: "POST" as const,
        url: "https://ep1.facebook.com" + path,
        host: "ep1.facebook.com",
        path,
        headers: {},
        query: {},
        bodyBase64: Buffer.from("xx").toString("base64")
      };
      const events = normalizeFacebook(req);
      expect(events).toHaveLength(1);
      expect(events[0]!.event).toBe(expected);
      expect(events[0]!.params.kind).toBe("config");
    }
  });

  it("does not dump binary-blob garbage into params on encrypted ep1 /activities", () => {
    // Synthetic "encrypted" body: mostly non-printable bytes. The previous
    // normalizer would split this on '&' and produce a parameter list of
    // replacement-char keys, which is unusable. We now emit a single
    // tagged event with metadata.
    const binaryBody = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03, 0xff, 0xfe, 0xfd, 0xfc]);
    const req = {
      capturedAt: "2026-05-21T20:01:00.000Z",
      method: "POST" as const,
      url: "https://ep1.facebook.com/v17.0/1214364280593764/activities",
      host: "ep1.facebook.com",
      path: "/v17.0/1214364280593764/activities",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      query: {},
      bodyBase64: binaryBody.toString("base64")
    };
    const events = normalizeFacebook(req);
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.event).toContain("activities");
    expect(e.params.kind).toBe("encrypted-ema");
    expect(e.params.decoded).toBe(false);
    // crucially: no garbage param keys
    for (const k of Object.keys(e.params)) {
      expect(k).toMatch(/^[A-Za-z0-9_\-\.]+$/);
    }
  });
});
