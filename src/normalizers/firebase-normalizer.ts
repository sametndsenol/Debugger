import { gunzipSync } from "node:zlib";
import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";
import { decodeFirebaseProtobuf, type DecodedFirebaseBundle } from "./firebase/protobuf-decoder.js";

/**
 * The Firebase iOS SDK transmits Google's reserved events using short
 * underscore-prefixed wire names (`_e`, `_vs`, `_s`…). The GA4 reporting
 * UI exposes them under their long names (`user_engagement`, `screen_view`,
 * `session_start`…). Showing only the wire short-name in the live debug
 * stream forces the data person to mentally translate every row, so we
 * expand them here and keep the original under `params._wire_event`.
 *
 * Source of truth: Firebase Analytics public events list + community
 * SDK source reads. Anything outside this table passes through unchanged.
 */
const FIREBASE_RESERVED_EVENT_NAMES: Readonly<Record<string, string>> = {
  _e:   "user_engagement",
  _ab:  "app_background",
  _aw:  "app_foreground",
  _ai:  "app_install",
  _au:  "app_update",
  _cd:  "app_clear_data",
  _err: "app_exception",
  _f:   "first_open",
  _ffr: "first_visit",
  _fot: "first_open_time",
  _iap: "in_app_purchase",
  _ln:  "app_link_open",
  _no:  "app_notification_open",
  _nr:  "app_notification_receive",
  _nf:  "app_notification_foreground",
  _op:  "app_remove",
  _s:   "session_start",
  _sn:  "screen_view",
  _ssr: "screen_view",
  _v:   "screen_view",
  _vs:  "screen_view",
  _xa:  "app_exception",
  _xu:  "user_engagement"
};

function expandReservedEventName(name: string): { display: string; wire?: string } {
  const mapped = FIREBASE_RESERVED_EVENT_NAMES[name];
  if (mapped) return { display: mapped, wire: name };
  return { display: name };
}

/**
 * Firebase Analytics (app-measurement.com) request shapes observed in the wild:
 *
 *   1. **iOS + modern Android (PRIMARY today)**: POST /a, body is gzipped
 *      Protocol Buffers. Schema is Google-internal and not publicly
 *      published — we use a community-reverse-engineered .proto
 *      (lari/firebase-ga4-app-measurement-protobuf). Decoded via
 *      `decodeFirebaseProtobuf`. This is what Defacto / Trendyol / most
 *      real apps send.
 *
 *   2. **Older Android / web hits**: POST /a, body is gzipped or plain
 *      form-urlencoded with repeated `en=<event_name>` entries and
 *      `ep.<name>=...` / `epn.<name>=...` params. The legacy parser
 *      below handles this.
 *
 *   3. **Debug/SDK config calls**: querystring carries `tid`, `cid`. Also
 *      handled by the legacy parser.
 *
 * The protobuf decoder is tried first; on failure (body isn't valid
 * protobuf — usually means it's actually the legacy form format) we
 * fall back to the legacy parser. If both produce nothing we emit one
 * "unknown" event so the user still sees the host hit.
 */
export function normalizeFirebase(req: CapturedRequest): NormalizedEvent[] {
  const rawBody = req.bodyBase64 ? decodeRawBody(req) : null;
  const textBody = rawBody ? bodyAsText(rawBody) : undefined;

  // 1. Try the modern protobuf path first.
  if (rawBody && rawBody.length > 0) {
    const bundles = decodeFirebaseProtobuf(rawBody);
    if (bundles && bundles.some((b) => b.events.length > 0)) {
      return bundles.flatMap((bundle) => protobufBundleToEvents(req, bundle, textBody));
    }
  }

  // 2. Legacy form-encoded fallback.
  const queryEvents = parseQueryStringForm(req);
  const bodyEvents = textBody ? parseQueryStringForm({ ...req, query: parseFormBody(textBody) }) : [];
  const merged = [...queryEvents, ...bodyEvents];
  if (merged.length === 0) {
    return [makeUnknownEvent(req, textBody)];
  }

  return merged.map((evt) => {
    const { display, wire } = expandReservedEventName(evt.event);
    if (wire) evt.params["_wire_event"] = wire;
    return {
    id: nanoid(8),
    vendor: "firebase" as const,
    event: display,
    timestamp: evt.timestamp ?? req.capturedAt,
    receivedAt: req.capturedAt,
    params: evt.params,
    user: {
      ...(typeof evt.params._uid === "string" ? { id: evt.params._uid as string } : {}),
      ...(typeof evt.params.cid === "string" ? { pseudoId: evt.params.cid as string } : {})
    },
    device: detectDevice(evt.params),
    revenue: detectRevenue(evt.params),
    raw: {
      method: req.method,
      url: req.url,
      host: req.host,
      path: req.path,
      headers: req.headers,
      bodyBase64: req.bodyBase64,
      bodyText: textBody
    },
    source: "proxy" as const
    };
  });
}

function protobufBundleToEvents(
  req: CapturedRequest,
  bundle: DecodedFirebaseBundle,
  textBody: string | undefined
): NormalizedEvent[] {
  const sharedDevice: NormalizedEvent["device"] = {
    platform:
      bundle.platform === "ios" || bundle.platform === "android"
        ? (bundle.platform as "ios" | "android")
        : undefined,
    model: bundle.deviceModel,
    osVersion: bundle.osVersion
  };
  const sharedUser: NormalizedEvent["user"] = {
    ...(bundle.appInstanceId ? { id: bundle.appInstanceId } : {}),
    ...(bundle.firebaseInstanceId ? { pseudoId: bundle.firebaseInstanceId } : {})
  };

  return bundle.events.map((evt) => {
    const params: Record<string, unknown> = { ...evt.params };
    // Surface bundle-level context inside the event params so it shows up
    // in the live debug grid + CSV export without needing extra columns.
    if (bundle.appId) params["_app_id"] = bundle.appId;
    if (bundle.appVersion) params["_app_version"] = bundle.appVersion;
    if (bundle.language) params["_language"] = bundle.language;
    if (Object.keys(bundle.userProperties).length > 0) {
      for (const [k, v] of Object.entries(bundle.userProperties)) {
        params[`user_${k}`] = v;
      }
    }

    const { display, wire } = expandReservedEventName(evt.name);
    if (wire) params["_wire_event"] = wire;

    return {
      id: nanoid(8),
      vendor: "firebase",
      event: display,
      timestamp: new Date(evt.timestampMillis).toISOString(),
      receivedAt: req.capturedAt,
      params,
      user: sharedUser,
      device: sharedDevice,
      revenue: detectRevenue(params),
      raw: {
        method: req.method,
        url: req.url,
        host: req.host,
        path: req.path,
        headers: req.headers,
        bodyBase64: req.bodyBase64,
        bodyText: textBody
      },
      source: "proxy"
    };
  });
}

function decodeRawBody(req: CapturedRequest): Buffer | null {
  if (!req.bodyBase64) return null;
  const buf = Buffer.from(req.bodyBase64, "base64");
  const encoding = req.headers["content-encoding"] ?? req.headers["Content-Encoding"];
  if (encoding === "gzip") {
    try {
      return gunzipSync(buf);
    } catch {
      return null;
    }
  }
  return buf;
}

function bodyAsText(buf: Buffer): string | undefined {
  const utf8 = buf.toString("utf8");
  if (/[\x00-\x08\x0E-\x1F]/.test(utf8.slice(0, 200))) {
    return undefined; // binary — skip text-mode parsing entirely
  }
  return utf8;
}

type ParsedEvent = { event: string; params: Record<string, unknown>; timestamp?: string };

function parseQueryStringForm(input: {
  query: Record<string, string | string[]>;
}): ParsedEvent[] {
  const eventNameRaw = input.query.en;
  const events: ParsedEvent[] = [];
  const names = Array.isArray(eventNameRaw)
    ? eventNameRaw
    : eventNameRaw !== undefined
      ? [eventNameRaw]
      : [];

  if (names.length === 0) return [];

  for (let i = 0; i < names.length; i += 1) {
    const params: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input.query)) {
      if (key === "en") continue;
      const value = pickIndex(val, i);
      if (value === undefined) continue;
      if (key.startsWith("ep.")) {
        params[key.slice(3)] = value;
      } else if (key.startsWith("epn.")) {
        const n = Number(value);
        params[key.slice(4)] = Number.isNaN(n) ? value : n;
      } else if (key.startsWith("up.")) {
        params[`user_${key.slice(3)}`] = value;
      } else {
        params[key] = value;
      }
    }
    events.push({ event: String(names[i]), params });
  }

  return events;
}

function pickIndex(value: string | string[], i: number): string | undefined {
  if (Array.isArray(value)) {
    if (value.length === 0) return undefined;
    return value[i] ?? value[0];
  }
  return value;
}

function parseFormBody(body: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const trimmed = body.trim();
  if (trimmed.length === 0) return out;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      flattenJsonIntoQuery(parsed, "", out);
      return out;
    } catch {
      /* fall through to form parsing */
    }
  }

  const pairs = body.split(/[&\n]/);
  for (const pair of pairs) {
    if (pair.length === 0) continue;
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const k = safeDecode(pair.slice(0, eq));
    const v = safeDecode(pair.slice(eq + 1));
    const existing = out[k];
    if (existing === undefined) {
      out[k] = v;
    } else if (Array.isArray(existing)) {
      existing.push(v);
    } else {
      out[k] = [existing, v];
    }
  }
  return out;
}

function flattenJsonIntoQuery(value: unknown, prefix: string, out: Record<string, string | string[]>): void {
  if (Array.isArray(value)) {
    if (prefix === "events") {
      for (const ev of value) {
        if (ev && typeof ev === "object" && "name" in ev) {
          const evObj = ev as Record<string, unknown>;
          appendQuery(out, "en", String(evObj.name));
          const evParams = (evObj.params ?? evObj.parameters ?? {}) as Record<string, unknown>;
          for (const [pk, pv] of Object.entries(evParams)) {
            if (typeof pv === "number") appendQuery(out, `epn.${pk}`, String(pv));
            else appendQuery(out, `ep.${pk}`, String(pv));
          }
        }
      }
      return;
    }
    for (let i = 0; i < value.length; i += 1) {
      flattenJsonIntoQuery(value[i], `${prefix}[${i}]`, out);
    }
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      flattenJsonIntoQuery(v, prefix ? `${prefix}.${k}` : k, out);
    }
    return;
  }
  if (prefix.length > 0 && value !== undefined && value !== null) {
    appendQuery(out, prefix, String(value));
  }
}

function appendQuery(out: Record<string, string | string[]>, key: string, val: string): void {
  const existing = out[key];
  if (existing === undefined) out[key] = val;
  else if (Array.isArray(existing)) existing.push(val);
  else out[key] = [existing, val];
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function detectDevice(params: Record<string, unknown>): NormalizedEvent["device"] {
  const platform =
    typeof params.platform === "string"
      ? (params.platform as string).toLowerCase()
      : undefined;
  if (platform === "android" || platform === "ios") {
    return { platform };
  }
  return { platform: "android" };
}

function detectRevenue(params: Record<string, unknown>): NormalizedEvent["revenue"] {
  const value = params.value;
  const currency = params.currency;
  if (typeof value !== "number" || typeof currency !== "string") return undefined;
  return { value, currency };
}

function makeUnknownEvent(req: CapturedRequest, body: string | undefined): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "firebase",
    event: "unknown",
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: {},
    raw: {
      method: req.method,
      url: req.url,
      host: req.host,
      path: req.path,
      headers: req.headers,
      bodyBase64: req.bodyBase64,
      bodyText: body
    },
    source: "proxy"
  };
}
