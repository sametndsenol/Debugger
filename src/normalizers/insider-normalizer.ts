import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * Insider (InOne) mobile SDK normalizer.
 *
 * Endpoints (mobile SDK):
 *  - POST https://mobile.useinsider.com/...           (event + session traffic)
 *  - POST https://unification.useinsider.com/...      (identity unification)
 *  - POST https://api.useinsider.com/...              (Unified InOne API shape)
 *  - GET/POST https://inicontent.com/... , inistatic  (template/content assets)
 *
 * Body is JSON. Insider sends a few different shapes depending on SDK
 * version and endpoint, so we probe several:
 *
 *   1) Unified API:   { users: [ { identifiers, attributes, events: [...] } ] }
 *   2) Batched:       { events: [ { event_name, timestamp, event_params } ] }
 *   3) Single event:  { event_name, event_params, ... }
 *
 * Each event carries a name (`event_name`/`name`/`ename`) and a params bag
 * (`event_params`/`parameters`/`params`/`attributes`). Identity comes from
 * `identifiers` (uuid + custom map) or flat `udid`/`uuid`/`insider_id` plus
 * the ad identifiers (`ios_ifa`/`gaid`/`advertising_id`).
 *
 * This is a best-effort parser: Insider's wire format is not publicly
 * documented and varies by build, so we always preserve the raw body in
 * `raw.bodyText` and fall back to a single descriptive event rather than
 * dropping traffic on the floor.
 */
export function normalizeInsider(req: CapturedRequest): NormalizedEvent[] {
  const path = pathOf(req);

  // Template / content / asset endpoints are not analytics events.
  const configKind = classifyConfigEndpoint(path, req.host);
  if (configKind) {
    return [configEvent(req, configKind)];
  }

  const rawBody = decodeRawBody(req);
  const decompressed = rawBody ? maybeDecompress(rawBody, req.headers) : null;
  const usableBody = decompressed ?? rawBody;
  const bodyText = usableBody ? usableBody.toString("utf8") : undefined;

  const body = parseJsonBody(bodyText);
  if (!body) {
    return [stubEvent(req, deriveEventNameFromPath(path), bodyText)];
  }

  // Pull a shared identity/device context from the envelope so every event
  // in a batch inherits it.
  const sharedIdentity = extractIdentity(body);
  const platform = detectPlatform(body, path, req.headers);

  const rawEvents = collectEvents(body);
  if (rawEvents.length === 0) {
    // No recognizable event array — treat the whole body as one event.
    const name = stringOf(body.event_name) ?? stringOf((body as Record<string, unknown>).name) ?? deriveEventNameFromPath(path);
    return [
      buildEvent(req, {
        name: name ?? "insider_event",
        params: flatten(body, ["users", "events"]),
        identity: sharedIdentity,
        platform,
        bodyText,
        timestamp: timestampOf(body, req)
      })
    ];
  }

  return rawEvents.map((re) =>
    buildEvent(req, {
      name: re.name,
      params: re.params,
      identity: mergeIdentity(sharedIdentity, re.identity),
      platform,
      bodyText,
      timestamp: re.timestamp ?? timestampOf(body, req)
    })
  );
}

// --- event collection -----------------------------------------------------

type RawEvent = {
  name: string;
  params: Record<string, unknown>;
  identity?: Identity;
  timestamp?: string;
};

function collectEvents(body: Record<string, unknown>): RawEvent[] {
  const out: RawEvent[] = [];

  // Shape 1: Unified API — users[].events[]
  const users = asArray(body.users);
  if (users) {
    for (const u of users) {
      if (!isObj(u)) continue;
      const uIdentity = extractIdentity(u);
      const evs = asArray(u.events);
      if (!evs) continue;
      for (const e of evs) {
        const re = toRawEvent(e);
        if (re) {
          re.identity = mergeIdentity(uIdentity, re.identity);
          out.push(re);
        }
      }
    }
    if (out.length > 0) return out;
  }

  // Shape 2: batched events[]
  const evs = asArray(body.events) ?? asArray(body.event_list) ?? asArray(body.eventList);
  if (evs) {
    for (const e of evs) {
      const re = toRawEvent(e);
      if (re) out.push(re);
    }
    if (out.length > 0) return out;
  }

  // Shape 3: single inline event
  if (stringOf(body.event_name) || stringOf((body as Record<string, unknown>).ename)) {
    const re = toRawEvent(body);
    if (re) out.push(re);
  }

  return out;
}

function toRawEvent(e: unknown): RawEvent | null {
  if (!isObj(e)) return null;
  const name =
    stringOf(e.event_name) ??
    stringOf(e.name) ??
    stringOf(e.ename) ??
    stringOf(e.type);
  if (!name) return null;

  const paramsSource =
    pickObject(e.event_params) ??
    pickObject(e.parameters) ??
    pickObject(e.params) ??
    pickObject(e.attributes) ??
    flatten(e, ["event_name", "name", "ename", "type", "timestamp", "event_time"]);

  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(paramsSource)) {
    params[k] = isObj(v) || Array.isArray(v) ? v : coerceMaybeNumber(v);
  }

  return {
    name,
    params,
    timestamp: timestampOf(e, undefined)
  };
}

// --- identity -------------------------------------------------------------

type Identity = {
  id?: string;
  pseudoId?: string;
  advertisingId?: string;
};

function extractIdentity(src: Record<string, unknown>): Identity {
  const identifiers = pickObject(src.identifiers);
  const custom = identifiers ? pickObject(identifiers.custom) : undefined;
  const udid = pickObject(src.udid);

  const advertisingId =
    stringOf(src.ios_ifa) ??
    stringOf(src.gaid) ??
    stringOf(src.advertising_id) ??
    stringOf(src.idfa) ??
    (udid ? stringOf(udid.ios_ifa) ?? stringOf(udid.gaid) ?? stringOf(udid.advertising_id) : undefined);

  const pseudoId =
    stringOf(src.uuid) ??
    stringOf(src.insider_id) ??
    (identifiers ? stringOf(identifiers.uuid) : undefined) ??
    (udid ? stringOf(udid.ios_ifv) ?? stringOf(udid.android_id) : undefined) ??
    stringOf(src.ios_ifv) ??
    stringOf(src.android_id);

  const id =
    (custom ? stringOf(custom.user_id) ?? stringOf(custom.email) ?? stringOf(custom.phone_number) : undefined) ??
    stringOf(src.user_id) ??
    stringOf(src.email);

  return { id, pseudoId, advertisingId };
}

function mergeIdentity(base?: Identity, extra?: Identity): Identity | undefined {
  if (!base && !extra) return undefined;
  const merged: Identity = {
    id: extra?.id ?? base?.id,
    pseudoId: extra?.pseudoId ?? base?.pseudoId,
    advertisingId: extra?.advertisingId ?? base?.advertisingId
  };
  if (!merged.id && !merged.pseudoId && !merged.advertisingId) return undefined;
  return merged;
}

// --- event construction ---------------------------------------------------

function buildEvent(
  req: CapturedRequest,
  args: {
    name: string;
    params: Record<string, unknown>;
    identity?: Identity;
    platform?: "android" | "ios";
    bodyText?: string;
    timestamp: string;
  }
): NormalizedEvent {
  const revenue = detectRevenue(args.params);
  return {
    id: nanoid(8),
    vendor: "insider",
    event: args.name,
    timestamp: args.timestamp,
    receivedAt: req.capturedAt,
    params: args.params,
    user: args.identity,
    device: args.platform ? { platform: args.platform } : undefined,
    revenue,
    raw: {
      method: req.method,
      url: req.url,
      host: req.host,
      path: pathOf(req),
      headers: req.headers,
      bodyBase64: req.bodyBase64,
      bodyText: args.bodyText
    },
    source: "proxy"
  };
}

function configEvent(req: CapturedRequest, kind: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "insider",
    event: `config:${kind}`,
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: { kind: "config", endpoint: kind, path: pathOf(req) },
    raw: {
      method: req.method,
      url: req.url,
      host: req.host,
      path: pathOf(req),
      headers: req.headers,
      bodyBase64: req.bodyBase64
    },
    source: "proxy"
  };
}

function stubEvent(req: CapturedRequest, eventName: string, bodyText?: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "insider",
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

// --- helpers --------------------------------------------------------------

function classifyConfigEndpoint(path: string, host?: string): string | null {
  const h = (host ?? "").toLowerCase();
  if (h.includes("inicontent") || h.includes("inistatic")) return "content_asset";
  const p = path.toLowerCase();
  const m = p.match(/\b(template|content|geofence|inapp|social[_-]?proof|smart[_-]?recommender|recommendation|web[_-]?push|partner[_-]?config|init|sdk[_-]?config|settings)\b/);
  if (m && m[1]) return m[1].replace(/[_-]/g, "_");
  return null;
}

function deriveEventNameFromPath(path: string): string {
  const m = path.match(/\/(event|events|unification|identify|session|attributes|purchase)\b/);
  if (m && m[1]) return m[1];
  const last = path.split("/").filter(Boolean).pop();
  return last && last.length < 40 ? last : "insider_event";
}

function detectPlatform(
  body: Record<string, unknown>,
  path: string,
  headers: Record<string, string>
): "android" | "ios" | undefined {
  const platRaw = String(body.platform ?? body.os ?? body.os_name ?? "").toLowerCase();
  if (platRaw.includes("android")) return "android";
  if (platRaw.includes("ios")) return "ios";

  const ua = (pickHeader(headers, "user-agent") ?? "").toLowerCase();
  if (ua.includes("android")) return "android";
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod") || ua.includes("cfnetwork") || ua.includes("darwin")) {
    return "ios";
  }
  return undefined;
}

function detectRevenue(params: Record<string, unknown>): { value: number; currency: string } | undefined {
  const v =
    params.amount ?? params.revenue ?? params.unit_sale_price ?? params.unit_price ?? params.price ?? params.total;
  const cur = params.currency ?? params.currency_code;
  if (v !== undefined && cur !== undefined) {
    const num = typeof v === "number" ? v : Number(v);
    if (!Number.isNaN(num) && typeof cur === "string") {
      return { value: num, currency: cur };
    }
  }
  return undefined;
}

function timestampOf(src: Record<string, unknown> | unknown, req: CapturedRequest | undefined): string {
  const obj = isObj(src) ? src : {};
  const t = obj.timestamp ?? obj.event_time ?? obj.event_timestamp ?? obj.time;
  if (typeof t === "number") {
    return t < 9999999999 ? new Date(t * 1000).toISOString() : new Date(t).toISOString();
  }
  if (typeof t === "string" && t.length > 0) {
    const n = Number(t);
    if (!Number.isNaN(n) && /^\d+$/.test(t)) {
      return n < 9999999999 ? new Date(n * 1000).toISOString() : new Date(n).toISOString();
    }
    const parsed = Date.parse(t);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return req ? req.capturedAt : new Date(0).toISOString();
}

function flatten(src: Record<string, unknown>, omit: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const skip = new Set(omit);
  for (const [k, v] of Object.entries(src)) {
    if (skip.has(k)) continue;
    out[k] = isObj(v) || Array.isArray(v) ? v : coerceMaybeNumber(v);
  }
  return out;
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
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return { events: parsed };
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return null;
}

function asArray(v: unknown): unknown[] | null {
  return Array.isArray(v) ? v : null;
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

function coerceMaybeNumber(v: unknown): unknown {
  if (typeof v !== "string") return v;
  if (v === "") return v;
  if (!/^-?\d+(\.\d+)?$/.test(v)) return v;
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}
