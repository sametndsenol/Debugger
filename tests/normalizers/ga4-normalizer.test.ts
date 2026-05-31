import { describe, it, expect } from "vitest";
import { normalizeGa4 } from "../../src/normalizers/ga4-normalizer.js";
import { makeGa4CollectRequest } from "../fixtures/make-fixtures.js";

describe("normalizeGa4", () => {
  it("splits a batched /g/collect query into one event per en=", () => {
    const events = normalizeGa4(makeGa4CollectRequest());
    expect(events).toHaveLength(2);

    const [login, screen] = events;
    expect(login!.event).toBe("login_success");
    expect(login!.params.method).toBe("email");
    expect(login!.params.duration_ms).toBe(120);
    expect(login!.user?.pseudoId).toBe("1234567890");

    expect(screen!.event).toBe("screen_view");
    expect(screen!.params.method).toBe("home");
    expect(screen!.params.duration_ms).toBe(0);
  });

  it("parses an /mp/collect JSON body", () => {
    const body = JSON.stringify({
      client_id: "cid-1",
      user_id: "u-42",
      events: [{ name: "purchase", params: { currency: "USD", value: 9.99 } }]
    });
    const events = normalizeGa4({
      capturedAt: "2026-05-19T00:00:00.000Z",
      method: "POST",
      url: "https://www.google-analytics.com/mp/collect",
      host: "www.google-analytics.com",
      path: "/mp/collect",
      headers: { "content-type": "application/json" },
      query: {},
      bodyBase64: Buffer.from(body, "utf8").toString("base64")
    });

    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("purchase");
    expect(events[0]!.params.value).toBe(9.99);
    expect(events[0]!.user?.id).toBe("u-42");
    expect(events[0]!.user?.pseudoId).toBe("cid-1");
    expect(events[0]!.revenue).toEqual({ value: 9.99, currency: "USD" });
  });
});
