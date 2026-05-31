import { describe, it, expect } from "vitest";
import { normalizeFirebase } from "../../src/normalizers/firebase-normalizer.js";
import { makeFirebaseGzipBodyRequest } from "../fixtures/make-fixtures.js";

describe("normalizeFirebase", () => {
  it("decodes a gzipped form-encoded purchase event body", () => {
    const req = makeFirebaseGzipBodyRequest();
    const events = normalizeFirebase(req);

    expect(events).toHaveLength(1);
    const evt = events[0]!;
    expect(evt.vendor).toBe("firebase");
    expect(evt.event).toBe("purchase");
    expect(evt.params.currency).toBe("TRY");
    expect(evt.params.value).toBe(499.99);
    expect(evt.params.transaction_id).toBe("ORD-123456");
    expect(evt.params.payment_type).toBe("credit_card");
    expect(evt.revenue).toEqual({ value: 499.99, currency: "TRY" });
    expect(evt.raw.bodyText).toContain("en=purchase");
    expect(evt.source).toBe("proxy");
  });

  it("produces an 'unknown' event when no event name is decodable", () => {
    const events = normalizeFirebase({
      capturedAt: "2026-05-19T00:00:00.000Z",
      method: "POST",
      url: "https://app-measurement.com/a",
      host: "app-measurement.com",
      path: "/a",
      headers: {},
      query: {},
      bodyBase64: ""
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("unknown");
  });

  it("expands a batched query with multiple en= entries", () => {
    const events = normalizeFirebase({
      capturedAt: "2026-05-19T00:00:00.000Z",
      method: "POST",
      url: "https://app-measurement.com/a",
      host: "app-measurement.com",
      path: "/a",
      headers: {},
      query: {
        en: ["login_success", "purchase"],
        "ep.method": ["email", "wallet"],
        "epn.value": ["0", "100"]
      },
      bodyBase64: ""
    });
    expect(events).toHaveLength(2);
    expect(events[0]!.event).toBe("login_success");
    expect(events[0]!.params.method).toBe("email");
    expect(events[1]!.event).toBe("purchase");
    expect(events[1]!.params.value).toBe(100);
  });

  it("expands Firebase wire-format short event names to GA4 reporting names", () => {
    // _e is the wire name for user_engagement and is what the iOS SDK
    // actually sends. The reporting UI shows it as user_engagement, so we
    // expand it on capture and preserve the original under _wire_event.
    const events = normalizeFirebase({
      capturedAt: "2026-05-19T00:00:00.000Z",
      method: "POST",
      url: "https://app-measurement.com/a",
      host: "app-measurement.com",
      path: "/a",
      headers: {},
      query: {
        en: ["_e", "_vs", "_s"],
        "epn.engagement_time_msec": ["1234", "0", "0"]
      },
      bodyBase64: ""
    });
    expect(events).toHaveLength(3);
    expect(events[0]!.event).toBe("user_engagement");
    expect(events[0]!.params._wire_event).toBe("_e");
    expect(events[1]!.event).toBe("screen_view");
    expect(events[1]!.params._wire_event).toBe("_vs");
    expect(events[2]!.event).toBe("session_start");
    expect(events[2]!.params._wire_event).toBe("_s");
  });
});
