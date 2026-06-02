import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * Adjust SDK calls:
 *   POST https://app.adjust.com/event
 *   POST https://app.adjust.com/session
 *   POST https://app.adjust.com/sdk_click
 *   POST https://app.adjust.com/install
 *
 * Body is application/x-www-form-urlencoded with keys:
 *   - event_token (per Adjust dashboard configuration)
 *   - revenue, currency
 *   - callback_params  (JSON-stringified map)
 *   - partner_params   (JSON-stringified map)
 *   - gps_adid / idfa  (advertising id)
 *   - app_token
 *   - environment      ("sandbox" or "production")
 */
export function normalizeAdjust(req: CapturedRequest): NormalizedEvent[] {
  const bodyParams = parseFormBody(decodeText(req));
  const path = pathOf(req);
  const eventName = inferEventName(path, bodyParams);

  const params: Record<string, unknown> = {};
  const addParam = (k: string, v: unknown): void => {
    // Auto-expand JSON-string values (e.g. last_skan_update, attribution).
    // Strings that look like a JSON object/array become nested data so
    // the live debug grid renders them as a tree, not an opaque blob.
    if (typeof v === "string" && (v.startsWith("{") || v.startsWith("["))) {
      try {
        params[k] = JSON.parse(v);
        return;
      } catch {
        /* not valid JSON — fall through and keep as string */
      }
    }
    params[k] = v;
  };

  // Query string first. The /attribution and /sdk_click calls carry their
  // payload in the query (not the body), so without this they showed empty.
  for (const [k, v] of Object.entries(req.query ?? {})) {
    addParam(k, Array.isArray(v) ? v.join(",") : v);
  }
  // Body params win over query on key collisions.
  for (const [k, v] of Object.entries(bodyParams)) {
    addParam(k, v);
  }
  if (bodyParams.event_token !== undefined) {
    params.token = bodyParams.event_token;
  }

  // The actual attribution result (network / campaign / adgroup / creative /
  // tracker) is returned in the response body — surface it so the user can see
  // where the click attributed, e.g. after opening an Adjust tracker link.
  applyAttributionResponse(req, params);

  const callbackJson = bodyParams.callback_params;
  if (typeof callbackJson === "string" && callbackJson.length > 0) {
    try {
      const cb = JSON.parse(callbackJson) as Record<string, unknown>;
      for (const [k, v] of Object.entries(cb)) {
        if (!(k in params)) params[k] = coerceMaybeNumber(v);
      }
    } catch {
      /* keep raw string in params */
    }
  }

  const partnerJson = bodyParams.partner_params;
  if (typeof partnerJson === "string" && partnerJson.length > 0) {
    try {
      const pp = JSON.parse(partnerJson) as Record<string, unknown>;
      params.partner_params_parsed = pp;
    } catch {
      /* ignore */
    }
  }

  const revenueNum =
    typeof bodyParams.revenue === "string" ? Number(bodyParams.revenue) : undefined;
  const currency =
    typeof bodyParams.currency === "string" ? (bodyParams.currency as string) : undefined;
  const advertisingId =
    typeof bodyParams.gps_adid === "string"
      ? (bodyParams.gps_adid as string)
      : typeof bodyParams.idfa === "string"
        ? (bodyParams.idfa as string)
        : undefined;

  if (revenueNum !== undefined && !Number.isNaN(revenueNum)) {
    params.revenue = revenueNum;
  }

  return [
    {
      id: nanoid(8),
      vendor: "adjust",
      event: eventName,
      timestamp: req.capturedAt,
      receivedAt: req.capturedAt,
      params,
      user: advertisingId ? { advertisingId } : undefined,
      device: {
        platform: bodyParams.os_name === "ios" ? "ios" : "android"
      },
      revenue:
        revenueNum !== undefined && !Number.isNaN(revenueNum) && currency !== undefined
          ? { value: revenueNum, currency }
          : undefined,
      raw: {
        method: req.method,
        url: req.url,
        host: req.host,
        path,
        headers: req.headers,
        bodyBase64: req.bodyBase64
      },
      source: "proxy"
    }
  ];
}

/**
 * Adjust's /attribution (and sometimes /session) response is JSON like:
 *   { "attribution": { "tracker_token": "...", "tracker_name": "Net::Camp::AdGr",
 *     "network": "...", "campaign": "...", "adgroup": "...", "creative": "..." } }
 * Sometimes the attribution fields sit at the top level instead. We attach the
 * whole object under `attribution` and lift the headline fields to the top so
 * they show in the live grid and CSV even when empty (kept as null).
 */
function applyAttributionResponse(req: CapturedRequest, params: Record<string, unknown>): void {
  if (!req.responseBodyBase64) return;
  let parsed: unknown;
  try {
    const text = Buffer.from(req.responseBodyBase64, "base64").toString("utf8").trim();
    if (!text || (text[0] !== "{" && text[0] !== "[")) return;
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object") return;

  const obj = parsed as Record<string, unknown>;
  const hasNested = !!obj.attribution && typeof obj.attribution === "object";
  const attribution = hasNested ? (obj.attribution as Record<string, unknown>) : obj;

  const fields = [
    "tracker_token",
    "tracker_name",
    "network",
    "campaign",
    "adgroup",
    "creative",
    "click_label",
    "adid"
  ];
  // Only treat the response as attribution when it's nested under `attribution`
  // or carries at least one headline field — otherwise it's a plain ack like
  // {"status":"OK"} and we keep it under `_response` without null-padding.
  const looksLikeAttribution = hasNested || fields.some((f) => f in attribution);
  if (!looksLikeAttribution) {
    if (params._response === undefined) params._response = obj;
    return;
  }

  params.attribution = attribution;
  // Lift headline fields so the user immediately sees where it attributed.
  // Set them null when absent so a "no attribution" result is explicit rather
  // than a missing key the user might mistake for "not captured".
  for (const f of fields) {
    if (params[f] === undefined) {
      params[f] = f in attribution ? attribution[f] : null;
    }
  }
}

function inferEventName(path: string, params: Record<string, unknown>): string {
  if (path.endsWith("/event")) {
    const token = params.event_token;
    return typeof token === "string" && token.length > 0 ? `event:${token}` : "event";
  }
  if (path.endsWith("/session")) return "session";
  if (path.endsWith("/sdk_click")) return "sdk_click";
  if (path.endsWith("/install")) return "install";
  if (path.endsWith("/attribution")) return "attribution";
  return path.replace(/^\//, "") || "unknown";
}

function pathOf(req: CapturedRequest): string {
  if (req.path) return req.path;
  try {
    return new URL(req.url).pathname;
  } catch {
    return "";
  }
}

function parseFormBody(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!body) return out;
  for (const pair of body.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq < 0) {
      out[safeDecode(pair)] = "";
      continue;
    }
    out[safeDecode(pair.slice(0, eq))] = safeDecode(pair.slice(eq + 1));
  }
  return out;
}

function decodeText(req: CapturedRequest): string {
  if (!req.bodyBase64) return "";
  return Buffer.from(req.bodyBase64, "base64").toString("utf8");
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function coerceMaybeNumber(v: unknown): unknown {
  if (typeof v !== "string") return v;
  if (v === "") return v;
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}
