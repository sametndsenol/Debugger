import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * Amplitude normalizer.
 *
 * Amplitude BATCHES: the SDK buffers events client-side and uploads many in a
 * single request, so one captured request becomes MANY normalized events. We
 * split the batch into one NormalizedEvent per array element.
 *
 * Endpoints / wire formats:
 *  - HTTP V2 / Batch (JSON):  POST https://api2.amplitude.com/2/httpapi  (or /batch,
 *      api.eu.amplitude.com). Body: { api_key, events: [ {event_type, ...}, ... ] }.
 *  - Legacy (form-encoded):   POST https://api.amplitude.com/  with
 *      e=<URL-encoded JSON array of events>&client=<key>&upload_time=...&checksum=...
 *
 * Each event object carries: event_type, event_properties, user_properties,
 * user_id, device_id, amplitude_id, session_id, time (ms), platform, os_name,
 * os_version, device_model, country, language, carrier, app_version, library,
 * adid/idfa/idfv, and (for revenue) revenue / price / quantity / productId /
 * revenueType / $revenue.
 */
export function normalizeAmplitude(req: CapturedRequest): NormalizedEvent[] {
  const rawBody = decodeRawBody(req);
  const decompressed = rawBody ? maybeDecompress(rawBody, req.headers) : null;
  const usableBody = decompressed ?? rawBody;
  const bodyText = usableBody ? usableBody.toString("utf8") : undefined;

  const rawEvents = extractEvents(bodyText);
  if (rawEvents.length === 0) {
    return [stubEvent(req, bodyText)];
  }

  return rawEvents.map((e) => buildEvent(req, e, bodyText));
}

// --- batch extraction -----------------------------------------------------

function extractEvents(bodyText?: string): Array<Record<string, unknown>> {
  if (!bodyText) return [];
  const trimmed = bodyText.trim();

  // JSON body (HTTP V2 / batch).
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.filter(isObj);
      if (isObj(parsed)) {
        const evs = parsed.events;
        if (Array.isArray(evs)) return evs.filter(isObj);
        // Some SDKs send a single event object.
        if (typeof parsed.event_type === "string") return [parsed];
      }
    } catch {
      /* fall through to form */
    }
  }

  // Legacy form-encoded: e=<json array>.
  try {
    const form = new URLSearchParams(trimmed);
    const e = form.get("e");
    if (e) {
      const parsed = JSON.parse(e);
      if (Array.isArray(parsed)) return parsed.filter(isObj);
      if (isObj(parsed)) return [parsed];
    }
  } catch {
    /* not form / not json */
  }
  return [];
}

// --- per-event construction -----------------------------------------------

function buildEvent(req: CapturedRequest, e: Record<string, unknown>, bodyText?: string): NormalizedEvent {
  const eventProps = pickObject(e.event_properties) ?? {};
  const userProps = pickObject(e.user_properties);

  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(eventProps)) params[k] = v;
  if (userProps && Object.keys(userProps).length > 0) params.user_properties = userProps;

  // Surface revenue-shaping fields so the grouping + revenue detection see them.
  for (const k of ["revenue", "$revenue", "price", "quantity", "productId", "revenueType"]) {
    if (e[k] !== undefined && !(k in params)) params[k] = e[k];
  }
  if (e.session_id !== undefined) params.session_id = e.session_id;

  const advertisingId =
    stringOf(e.adid) ?? stringOf(e.idfa) ?? stringOf(e.android_adid) ?? stringOf(e.gps_adid);
  const pseudoId = stringOf(e.device_id) ?? numOrStr(e.amplitude_id) ?? stringOf(e.idfv);
  const userId = stringOf(e.user_id);

  return {
    id: nanoid(8),
    vendor: "amplitude",
    event: stringOf(e.event_type) ?? "unknown",
    timestamp: timestampOf(e, req),
    receivedAt: req.capturedAt,
    params,
    user: userId || advertisingId || pseudoId ? { id: userId, advertisingId, pseudoId } : undefined,
    device: deviceOf(e),
    revenue: detectRevenue(e, eventProps),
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

function deviceOf(e: Record<string, unknown>): NormalizedEvent["device"] {
  const platRaw = String(e.platform ?? e.os_name ?? "").toLowerCase();
  let platform: "android" | "ios" | undefined;
  if (platRaw.includes("android")) platform = "android";
  else if (platRaw.includes("ios") || platRaw.includes("iphone") || platRaw.includes("ipados")) platform = "ios";
  const model = stringOf(e.device_model);
  const osVersion = stringOf(e.os_version);
  if (!platform && !model && !osVersion) return undefined;
  return { platform, model, osVersion };
}

function detectRevenue(
  e: Record<string, unknown>,
  eventProps: Record<string, unknown>
): { value: number; currency?: string } | undefined {
  const rev = e.revenue ?? e["$revenue"];
  const price = e.price;
  const qty = e.quantity;
  let value: number | undefined;
  if (rev !== undefined) {
    const n = Number(rev);
    if (!Number.isNaN(n)) value = n;
  } else if (price !== undefined) {
    const p = Number(price);
    const q = qty !== undefined ? Number(qty) : 1;
    if (!Number.isNaN(p)) value = !Number.isNaN(q) ? p * q : p;
  }
  if (value === undefined) return undefined;
  const currency =
    stringOf(eventProps.currency) ?? stringOf(eventProps.$currency) ?? stringOf(e.currency);
  return currency ? { value, currency } : { value };
}

function stubEvent(req: CapturedRequest, bodyText?: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "amplitude",
    event: deriveEventNameFromPath(pathOf(req)),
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

// --- helpers --------------------------------------------------------------

function deriveEventNameFromPath(path: string): string {
  if (path.includes("/batch")) return "batch";
  if (path.includes("httpapi")) return "httpapi";
  const last = path.split("/").filter(Boolean).pop();
  return last && last.length < 40 ? last : "amplitude";
}

function timestampOf(e: Record<string, unknown>, req: CapturedRequest): string {
  const t = e.time ?? e.timestamp;
  if (typeof t === "number") {
    return t < 9999999999 ? new Date(t * 1000).toISOString() : new Date(t).toISOString();
  }
  if (typeof t === "string" && /^\d+$/.test(t)) {
    const n = Number(t);
    return n < 9999999999 ? new Date(n * 1000).toISOString() : new Date(n).toISOString();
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

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function pickObject(v: unknown): Record<string, unknown> | undefined {
  return isObj(v) ? v : undefined;
}

function stringOf(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function numOrStr(v: unknown): string | undefined {
  if (typeof v === "string" && v.length > 0) return v;
  if (typeof v === "number") return String(v);
  return undefined;
}
