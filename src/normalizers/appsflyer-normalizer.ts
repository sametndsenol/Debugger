import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * AppsFlyer SDK normalizer.
 *
 * Endpoints (mobile SDK 6.x):
 *  - POST https://<app_id>.api{2,3}.appsflyer.com/api/v6.X/androidevent
 *  - POST https://<app_id>.api{2,3}.appsflyer.com/api/v6.X/iosevent
 *  - POST https://<app_id>.api{2,3}.appsflyer.com/api/v6.X/install_event
 *  - POST https://launches.appsflyer.com/api/v1/launch
 *  - POST https://t.appsflyer.com/api/v4/firstlaunch/<app_id>
 *  - POST https://gcdsdk.appsflyer.com/install_data/v3/<app_id>
 *  - POST https://onelink-conv.appsflyer.com/api/v1/onelink-data
 *  - POST https://register.appsflyersdk.com/api/v6.0/register
 *  - POST https://validate.appsflyer.com/api/v1/event/inapp
 *
 * Body is JSON. Common keys:
 *   appsflyerKey, app_id, uid, advertisingId / idfa, idfv,
 *   af_events_api, eventName, eventValue (stringified JSON),
 *   eventTime, lang, model, brand, sdk, deviceData{...}, appVersionName.
 */
export function normalizeAppsFlyer(req: CapturedRequest): NormalizedEvent[] {
  const path = pathOf(req);
  const rawBody = decodeRawBody(req);
  const decompressed = rawBody ? maybeDecompress(rawBody, req.headers) : null;
  const usableBody = decompressed ?? rawBody;
  const bodyText = usableBody ? usableBody.toString("utf8") : undefined;

  const body = parseJsonBody(bodyText);
  if (!body) {
    return [stubEvent(req, deriveEventNameFromPath(path), bodyText)];
  }

  const eventName =
    stringOf(body.eventName) ??
    stringOf(body.event_name) ??
    deriveEventNameFromPath(path);

  // eventValue can be a JSON string OR an already-decoded object.
  const eventValue = decodeEventValue(body.eventValue ?? body.event_value);

  const params: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(body)) {
    if (k === "eventName" || k === "event_name") continue;
    if (k === "eventValue" || k === "event_value") continue;
    if (k === "deviceData") {
      params.device_data = v;
      continue;
    }
    if (typeof v === "object" && v !== null) {
      params[k] = v;
    } else {
      params[k] = coerceMaybeNumber(v);
    }
  }

  if (eventValue) {
    for (const [k, v] of Object.entries(eventValue)) {
      // Don't clobber root-level keys.
      if (!(k in params)) params[k] = coerceMaybeNumber(v);
    }
  }

  const advertisingId =
    stringOf(body.advertisingId) ??
    stringOf(body.idfa) ??
    stringOf(body.android_id) ??
    stringOf((body.deviceData as Record<string, unknown> | undefined)?.idfa);

  const pseudoId =
    stringOf(body.uid) ??
    stringOf(body.appsflyerUID) ??
    stringOf(body.appsflyer_uid) ??
    stringOf(body.idfv) ??
    stringOf(body.cuid);

  const userId = stringOf(body.customerUserId) ?? stringOf(body.customer_user_id);

  const platform = detectPlatform(body, path, req.headers);

  const revenue = detectRevenue(eventValue, params);

  return [
    {
      id: nanoid(8),
      vendor: "appsflyer",
      event: eventName ?? "unknown",
      timestamp: timestampOf(body, req),
      receivedAt: req.capturedAt,
      params,
      user:
        userId || advertisingId || pseudoId
          ? { id: userId, advertisingId, pseudoId }
          : undefined,
      device: platform ? { platform } : undefined,
      revenue,
      raw: {
        method: req.method,
        url: req.url,
        host: req.host,
        path,
        headers: req.headers,
        bodyBase64: req.bodyBase64,
        bodyText
      },
      source: "proxy"
    }
  ];
}

// --- helpers --------------------------------------------------------------

function stubEvent(req: CapturedRequest, eventName: string, bodyText?: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "appsflyer",
    event: eventName,
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: {
      endpoint_path: pathOf(req),
      body_bytes: req.bodyBase64 ? Buffer.from(req.bodyBase64, "base64").length : 0,
      decoded: false
    },
    raw: {
      method: req.method,
      url: req.url,
      host: req.host,
      path: pathOf(req),
      headers: req.headers,
      bodyBase64: req.bodyBase64,
      bodyText
    },
    source: "proxy"
  };
}

function deriveEventNameFromPath(path: string): string {
  // /api/v6.16/androidevent → "androidevent"
  // /install_data/v3/<app_id> → "install_data"
  // /api/v4/firstlaunch/<app_id> → "firstlaunch"
  // /api/v1/launch → "launch"
  // /api/v1/onelink-data → "onelink-data"
  // /api/v6.0/register → "register"
  const m = path.match(/\/(install_data|firstlaunch|launch|androidevent|iosevent|install_event|register|onelink-data|inapp)\b/);
  if (m && m[1]) return m[1];
  const last = path.split("/").filter(Boolean).pop();
  return last && last.length < 40 ? last : "appsflyer";
}

function decodeEventValue(raw: unknown): Record<string, unknown> | null {
  if (raw == null) return null;
  if (typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        /* not JSON */
      }
    }
    // Some SDK builds send eventValue as a single scalar — wrap it.
    return { value: raw };
  }
  return null;
}

function detectPlatform(
  body: Record<string, unknown>,
  path: string,
  headers: Record<string, string>
): "android" | "ios" | undefined {
  if (path.includes("/androidevent") || path.includes("android")) return "android";
  if (path.includes("/iosevent") || path.includes("ios")) return "ios";

  const platRaw = String(body.platform ?? body.platformextension ?? "").toLowerCase();
  if (platRaw.includes("android")) return "android";
  if (platRaw.includes("ios")) return "ios";

  const ua = (pickHeader(headers, "user-agent") ?? "").toLowerCase();
  if (ua.includes("android")) return "android";
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod") || ua.includes("cfnetwork")) {
    return "ios";
  }
  return undefined;
}

function detectRevenue(
  eventValue: Record<string, unknown> | null,
  params: Record<string, unknown>
): { value: number; currency: string } | undefined {
  const candidates = [eventValue, params].filter(Boolean) as Array<Record<string, unknown>>;
  for (const c of candidates) {
    const v = c.af_revenue ?? c.revenue ?? c.af_price ?? c.price;
    const cur = c.af_currency ?? c.currency ?? c.af_content_currency;
    if (v !== undefined && cur !== undefined) {
      const num = typeof v === "number" ? v : Number(v);
      if (!Number.isNaN(num) && typeof cur === "string") {
        return { value: num, currency: cur };
      }
    }
  }
  return undefined;
}

function timestampOf(body: Record<string, unknown>, req: CapturedRequest): string {
  const t = body.eventTime ?? body.event_time ?? body.timestamp;
  if (typeof t === "number") {
    if (t < 9999999999) return new Date(t * 1000).toISOString();
    return new Date(t).toISOString();
  }
  if (typeof t === "string" && t.length > 0) {
    const n = Number(t);
    if (!Number.isNaN(n)) {
      return n < 9999999999 ? new Date(n * 1000).toISOString() : new Date(n).toISOString();
    }
    const parsed = Date.parse(t);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return req.capturedAt;
}

function pathOf(req: CapturedRequest): string {
  if (req.path) return req.path;
  try {
    return new URL(req.url).pathname;
  } catch {
    return "";
  }
}

function decodeRawBody(req: CapturedRequest): Buffer | null {
  if (!req.bodyBase64) return null;
  try {
    return Buffer.from(req.bodyBase64, "base64");
  } catch {
    return null;
  }
}

function maybeDecompress(buf: Buffer, headers: Record<string, string>): Buffer | null {
  const enc = (pickHeader(headers, "content-encoding") ?? "").toLowerCase();
  try {
    if (enc === "gzip" || (buf[0] === 0x1f && buf[1] === 0x8b)) return gunzipSync(buf);
    if (enc === "deflate") return inflateSync(buf);
    if (enc === "br") return brotliDecompressSync(buf);
  } catch {
    /* fall through */
  }
  return null;
}

function pickHeader(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function parseJsonBody(body?: string): Record<string, unknown> | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* not JSON */
  }
  return null;
}

function stringOf(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function coerceMaybeNumber(v: unknown): unknown {
  if (typeof v !== "string") return v;
  if (v === "") return v;
  if (!/^-?\d+(\.\d+)?$/.test(v)) return v;
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}
