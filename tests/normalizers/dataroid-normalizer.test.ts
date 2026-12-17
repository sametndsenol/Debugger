import { describe, expect, it } from "vitest";
import { normalizeRequest } from "../../src/normalizers/normalize.js";
import { detectVendor } from "../../src/normalizers/endpoints.js";
import type { CapturedRequest } from "../../src/normalizers/normalized-event.js";

function req(path: string, body?: unknown, host = "tenant.api.dataroid.com"): CapturedRequest {
  return {
    capturedAt: "2026-12-17T09:00:00.000Z",
    method: body ? "POST" : "GET",
    url: `https://${host}${path}`,
    host,
    path,
    headers: { "content-type": "application/json" },
    query: {},
    bodyBase64: body ? Buffer.from(JSON.stringify(body)).toString("base64") : undefined
  };
}

const ctx = { di: "DEVICE-1", dp: { pt: "IOS", dm: "iPhone18,4", ov: "27.2", pn: "com.example.bank", vn: "7.17.0", sv: "3.13.7" } };

describe("dataroid normalizer", () => {
  it("detects SaaS and self-hosted hosts", () => {
    expect(detectVendor("https://tenant.api.dataroid.com/collector/collect/event")).toBe("dataroid");
    expect(detectVendor("https://dataroid.examplebank.com.tr/collector/collect/event")).toBe("dataroid");
  });

  it("splits a batched collect/event body into events", () => {
    const evts = normalizeRequest(
      req("/collector/collect/event", {
        c: ctx,
        events: [
          {
            eventName: "LOGIN",
            eventId: "E1",
            customerId: "CUST-1",
            clientCreationDate: "2026-12-17T11:55:05.015+0300",
            clientSession: { sessionId: "S1" },
            attributes: { _super: { CustomerType: "INDIVIDUAL" }, Method: "password" }
          },
          { eventName: "POPUP", attributes: { Title: "x" } }
        ]
      })
    );
    expect(evts.map((e) => e.event)).toEqual(["LOGIN", "POPUP"]);
    const login = evts[0]!;
    expect(login.vendor).toBe("dataroid");
    expect(login.timestamp).toBe("2026-12-17T08:55:05.015Z");
    expect(login.params.Method).toBe("password");
    expect(login.params.super_properties).toEqual({ CustomerType: "INDIVIDUAL" });
    expect(login.params.session_id).toBe("S1");
    expect(login.user).toEqual({ id: "CUST-1", pseudoId: "DEVICE-1" });
    expect(login.device).toEqual({ platform: "ios", model: "iPhone18,4", osVersion: "27.2" });
  });

  it("prefixes APM records and renames their short keys", () => {
    const [e] = normalizeRequest(
      req("/collector/collect/apm", { c: ctx, events: [{ eventName: "httpCall", attributes: { ht: "api.example", sc: 200, s: true } }] })
    );
    expect(e!.event).toBe("apm:httpCall");
    expect(e!.params).toMatchObject({ host: "api.example", status_code: 200, success: true });
  });

  it("marks SDK config fetches as config events", () => {
    expect(normalizeRequest(req("/sdk-config/abc"))[0]!.event).toBe("config:sdk_config");
    expect(normalizeRequest(req("/inapp-message/in-app/v2"))[0]!.event).toBe("config:inapp_message");
  });
});
