import { gzipSync } from "node:zlib";

/**
 * Helpers used by tests to produce realistic captured requests.
 * Keeping these as functions (not static JSON) lets us regenerate
 * fixtures on demand and ensures the gzip path actually round-trips.
 */

export function makeFirebaseGzipBodyRequest(): {
  capturedAt: string;
  method: "POST";
  url: string;
  host: string;
  path: string;
  headers: Record<string, string>;
  query: Record<string, string | string[]>;
  bodyBase64: string;
} {
  const formBody =
    "v=1&tid=G-XYZ&cid=1234567890&en=purchase&ep.currency=TRY&epn.value=499.99" +
    "&ep.transaction_id=ORD-123456&ep.payment_type=credit_card";
  const gz = gzipSync(Buffer.from(formBody, "utf8"));
  return {
    capturedAt: "2026-05-19T11:21:04.000Z",
    method: "POST",
    url: "https://app-measurement.com/a?v=1",
    host: "app-measurement.com",
    path: "/a",
    headers: { "content-encoding": "gzip", "content-type": "application/x-www-form-urlencoded" },
    query: { v: "1" },
    bodyBase64: gz.toString("base64")
  };
}

export function makeGa4CollectRequest(): {
  capturedAt: string;
  method: "POST";
  url: string;
  host: string;
  path: string;
  headers: Record<string, string>;
  query: Record<string, string | string[]>;
  bodyBase64: string;
} {
  const query: Record<string, string | string[]> = {
    v: "2",
    tid: "G-XYZ",
    cid: "1234567890",
    en: ["login_success", "screen_view"],
    "ep.method": ["email", "home"],
    "epn.duration_ms": ["120", "0"]
  };
  return {
    capturedAt: "2026-05-19T11:22:04.000Z",
    method: "POST",
    url: "https://www.google-analytics.com/g/collect?v=2&tid=G-XYZ",
    host: "www.google-analytics.com",
    path: "/g/collect",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    query,
    bodyBase64: ""
  };
}

export function makeAdjustEventRequest(): {
  capturedAt: string;
  method: "POST";
  url: string;
  host: string;
  path: string;
  headers: Record<string, string>;
  query: Record<string, string | string[]>;
  bodyBase64: string;
} {
  const body =
    "event_token=abc123&revenue=499.99&currency=TRY" +
    "&callback_params=" + encodeURIComponent(JSON.stringify({ order_id: "ORD-123456" })) +
    "&app_token=mytoken&environment=sandbox&gps_adid=adid-xyz";
  return {
    capturedAt: "2026-05-19T11:23:04.000Z",
    method: "POST",
    url: "https://app.adjust.com/event",
    host: "app.adjust.com",
    path: "/event",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    query: {},
    bodyBase64: Buffer.from(body, "utf8").toString("base64")
  };
}
