import { describe, it, expect } from "vitest";
import { normalizeTikTok } from "../../src/normalizers/tiktok-normalizer.js";

describe("normalizeTikTok", () => {
  it("extracts multiple events, timestamps, revenues, user context and device platform from batch SDK payload", () => {
    const payload = {
      events: [
        {
          event: "Install",
          timestamp: 1643723400, // Unix timestamp in seconds
          properties: {
            is_first_install: "true"
          }
        },
        {
          event: "Purchase",
          timestamp: 1716150000000, // Unix timestamp in milliseconds
          properties: {
            value: 29.99,
            currency: "EUR"
          }
        }
      ],
      context: {
        device: {
          platform: "iOS",
          idfa: "idfa-tiktok-123"
        }
      }
    };

    const req = {
      capturedAt: "2026-05-20T12:00:00.000Z",
      method: "POST" as const,
      url: "https://analytics.tiktok.com/api/v2/app/batch/",
      host: "analytics.tiktok.com",
      path: "/api/v2/app/batch/",
      headers: {
        "content-type": "application/json"
      },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
    };

    const events = normalizeTikTok(req);
    expect(events).toHaveLength(2);

    const e0 = events[0]!;
    expect(e0.vendor).toBe("tiktok");
    expect(e0.event).toBe("Install");
    expect(e0.timestamp).toBe(new Date(1643723400 * 1000).toISOString());
    expect(e0.user?.advertisingId).toBe("idfa-tiktok-123");
    expect(e0.device?.platform).toBe("ios");
    expect(e0.params.is_first_install).toBe("true");

    const e1 = events[1]!;
    expect(e1.vendor).toBe("tiktok");
    expect(e1.event).toBe("Purchase");
    expect(e1.timestamp).toBe(new Date(1716150000000).toISOString());
    expect(e1.revenue).toEqual({ value: 29.99, currency: "EUR" });
    expect(e1.device?.platform).toBe("ios");
  });

  it("extracts single event from Business Events API format", () => {
    const payload = {
      event: "CompletePayment",
      event_time: "1716150000",
      properties: {
        value: 120,
        currency: "USD"
      },
      user: {
        external_id: "hashed_ext_id",
        gaid: "gaid-tiktok-456"
      }
    };

    const req = {
      capturedAt: "2026-05-20T12:05:00.000Z",
      method: "POST" as const,
      url: "https://business-api.tiktok.com/open_api/v1.3/event/track/",
      host: "business-api.tiktok.com",
      path: "/open_api/v1.3/event/track/",
      headers: {
        "content-type": "application/json"
      },
      query: {},
      bodyBase64: Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
    };

    const events = normalizeTikTok(req);
    expect(events).toHaveLength(1);

    const e = events[0]!;
    expect(e.vendor).toBe("tiktok");
    expect(e.event).toBe("CompletePayment");
    expect(e.timestamp).toBe(new Date(1716150000 * 1000).toISOString());
    expect(e.revenue).toEqual({ value: 120, currency: "USD" });
    expect(e.user?.advertisingId).toBe("gaid-tiktok-456");
    expect(e.user?.pseudoId).toBe("hashed_ext_id");
  });
});
