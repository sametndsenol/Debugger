import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * Dataroid (AppConnect) mobile SDK normalizer.
 *
 * Hosts: SaaS tenants live at <tenant>.api.dataroid.com; banks often self-host
 * on their own domain, so detection is by the "dataroid" keyword.
 *
 * Endpoints (observed, iOS SDK 3.13):
 *  - POST /collector/collect/event  -> analytics events (batched)
 *  - POST /collector/collect/apm    -> performance records (httpCall, …)
 *  - GET  /sdk-config/…, /inapp-message/…, /push-manager/…,
 *         /context-trigger-dispatcher/…  -> SDK config fetches, not events
 *
 * Body shape:
 *   {
 *     "c": { "di": <deviceId>, "dp": { pt, dm, ov, pn, vn, sv, … } },
 *     "events": [
 *       { eventName, eventId, clientCreationDate, customerId, aid,
 *         attributes: { _super: {…super properties}, …event attributes },
 *         clientSession: { sessionId, startDateTime, stopDateTime?, duration? } }
 *     ]
 *   }
 */
export function normalizeDataroid(req: CapturedRequest): NormalizedEvent[] {
  const path = pathOf(req);
  const lower = path.toLowerCase();

  if (!lower.includes("/collect")) {
    return [configEvent(req, configKind(lower))];
  }
  const stream = lower.includes("/apm") ? "apm" : "event";

  const buf = decodeRawBody(req);
  const bodyText = buf ? (maybeDecompress(buf, req.headers) ?? buf).toString("utf8") : undefined;
  const body = parseJson(bodyText);
  const events = body && Array.isArray(body.events) ? body.events : null;
  if (!body || !events || events.length === 0) {
    return [stubEvent(req, stream, bodyText)];
  }

  const ctx = obj(body.c) ?? {};
  const dp = obj(ctx.dp) ?? {};
  const deviceId = str(ctx.di);
  const platform = platformOf(str(dp.pt));
  const device = {
    platform,
    model: str(dp.dm),
    osVersion: str(dp.ov)
  };
  const app = {
    app_package: str(dp.pn),
    app_version: str(dp.vn),
    app_build: str(dp.vc),
    sdk_version: str(dp.sv),
    language: str(dp.ln),
    country: str(dp.cn),
    timezone: str(dp.tz)
  };

  const out: NormalizedEvent[] = [];
  for (const raw of events) {
    const e = obj(raw);
    if (!e) continue;
    const attrs = { ...(obj(e.attributes) ?? {}) };
    const superProps = obj(attrs._super);
    delete attrs._super;

    const params: Record<string, unknown> =
      stream === "apm" ? readableApm(attrs) : attrs;
    if (superProps && Object.keys(superProps).length > 0) params.super_properties = superProps;

    const session = obj(e.clientSession);
    if (session) {
      if (session.sessionId !== undefined) params.session_id = session.sessionId;
      if (session.duration !== undefined) params.session_duration_ms = session.duration;
    }
    if (e.eventId !== undefined) params.event_id = e.eventId;
    for (const [k, v] of Object.entries(app)) if (v !== undefined) params[k] = v;

    const name = str(e.eventName) ?? "dataroid_event";
    out.push({
      id: nanoid(8),
      vendor: "dataroid",
      event: stream === "apm" ? `apm:${name}` : name,
      timestamp: isoOf(str(e.clientCreationDate)) ?? req.capturedAt,
      receivedAt: req.capturedAt,
      params,
      user: { id: str(e.customerId), pseudoId: deviceId },
      device,
      raw: rawOf(req, bodyText),
      source: "proxy"
    });
  }
  return out.length > 0 ? out : [stubEvent(req, stream, bodyText)];
}

/** APM attributes use 2-letter keys; give them readable names. */
function readableApm(attrs: Record<string, unknown>): Record<string, unknown> {
  const names: Record<string, string> = {
    ht: "host",
    ph: "path",
    sc: "status_code",
    s: "success",
    ct: "connection_type",
    sch: "scheme",
    du: "duration_ms",
    rs: "response_size",
    rq: "request_size",
    m: "method"
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attrs)) out[names[k] ?? k] = v;
  return out;
}

function configKind(path: string): string {
  const seg = path.split("/").filter(Boolean)[0];
  return (seg ?? "config").replace(/[^a-z0-9]+/gi, "_");
}

function configEvent(req: CapturedRequest, kind: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "dataroid",
    event: `config:${kind}`,
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: { kind: "config", endpoint: kind, path: pathOf(req) },
    raw: rawOf(req),
    source: "proxy"
  };
}

function stubEvent(req: CapturedRequest, stream: string, bodyText?: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "dataroid",
    event: `collect:${stream}`,
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: {
      endpoint_path: pathOf(req),
      body_bytes: req.bodyBase64 ? Buffer.from(req.bodyBase64, "base64").length : 0,
      decoded: false
    },
    raw: rawOf(req, bodyText),
    source: "proxy"
  };
}

// --- helpers --------------------------------------------------------------

function rawOf(req: CapturedRequest, bodyText?: string): NormalizedEvent["raw"] {
  return {
    method: req.method,
    url: req.url,
    host: req.host,
    path: pathOf(req),
    headers: req.headers,
    bodyBase64: req.bodyBase64,
    bodyText
  };
}

function pathOf(req: CapturedRequest): string {
  if (req.path) return req.path;
  try {
    return new URL(req.url).pathname;
  } catch {
    return "";
  }
}

function platformOf(pt?: string): "android" | "ios" | undefined {
  const p = (pt ?? "").toLowerCase();
  if (p.includes("ios")) return "ios";
  if (p.includes("android")) return "android";
  return undefined;
}

/** "2026-12-17T11:51:00.752+0300" -> ISO with a parseable offset. */
function isoOf(v?: string): string | undefined {
  if (!v) return undefined;
  const fixed = v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const d = new Date(fixed);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | undefined {
  if (typeof v === "string" && v) return v;
  if (typeof v === "number") return String(v);
  return undefined;
}

function parseJson(text?: string): Record<string, unknown> | null {
  if (!text) return null;
  try {
    return obj(JSON.parse(text));
  } catch {
    return null;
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
  const enc = (Object.entries(headers).find(([k]) => k.toLowerCase() === "content-encoding")?.[1] ?? "").toLowerCase();
  try {
    if (enc === "gzip" || (buf[0] === 0x1f && buf[1] === 0x8b)) return gunzipSync(buf);
    if (enc === "deflate") return inflateSync(buf);
    if (enc === "br") return brotliDecompressSync(buf);
  } catch {
    /* fall through */
  }
  return null;
}
