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
});
