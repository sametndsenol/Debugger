import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * Facebook SDK normalizer.
 *
 * Endpoints observed in the wild:
 *  - graph.facebook.com/<api-version>/<app_id>/activities (form-urlencoded or JSON)
 *  - graph.facebook.com/<api-version>/<app_id>/events     (JSON)
 *  - ep1.facebook.com / ep2..ep4 /<api-version>/<app_id>/activities
 *    Encrypted Mobile App Events (EMAE) — body is a binary blob that is
 *    either gzipped form-encoded data OR an opaque AES-encrypted bundle.
 *    We try decompression first; if the result still looks binary we
 *    surface the request as a non-fatal "encrypted" event with metadata
 *    so the user can still see that traffic exists instead of an
 *    "unknown" or — worse — a parameter list full of replacement chars.
 *
 * Other ep1 endpoints (model_asset, server_domain_infos,
 * ios_skadnetwork_conversion_config) are FB SDK config fetches, not
 * user-triggered events. We classify them by URL path and don't try to
 * decode their bodies.
 */
export function normalizeFacebook(req: CapturedRequest): NormalizedEvent[] {
  const path = pathOf(req);
  const rawBody = decodeRawBody(req);
  const decompressed = rawBody ? maybeDecompress(rawBody, req.headers) : null;
  const usableBody = decompressed ?? rawBody;
  const bodyText = usableBody ? bodyAsText(usableBody) : undefined;

  // Config / non-event endpoints — surface as a single tagged event with
  // the URL path so the user knows what SDK call it was.
  const configEvent = classifyConfigEndpoint(path);
  if (configEvent !== null) {
    return [
      makeEvent(req, configEvent, {
        endpoint_path: path,
        body_bytes: rawBody ? rawBody.length : 0,
        content_type: pickHeader(req.headers, "content-type") ?? "",
        decoded: false,
        kind: "config"
      }, undefined, undefined, undefined, bodyText)
    ];
  }

  // If we couldn't get parseable text out of the body (e.g. encrypted EMAE
  // on ep1.facebook.com), don't dump garbage into the params grid. Emit a
  // single descriptive event so the live debug stream still shows the hit.
  if (!bodyText || isLikelyBinary(bodyText)) {
    return [
      makeEvent(req, deriveEventNameFromPath(path) ?? "activities (encrypted)", {
        endpoint_path: path,
        body_bytes: rawBody ? rawBody.length : 0,
        content_encoding: pickHeader(req.headers, "content-encoding") ?? "",
        content_type: pickHeader(req.headers, "content-type") ?? "",
        decoded: false,
        kind: "encrypted-ema",
        note: "Facebook SDK 14+ Encrypted Mobile App Events. Server-side decryption only — body cannot be inspected client-side."
      }, undefined, undefined, undefined, undefined)
    ];
  }

  const bodyParams = parseBody(bodyText);

  const advertisingId = stringOf(bodyParams.advertiser_id);
  const pseudoId = stringOf(bodyParams.anon_id) ?? stringOf(bodyParams.app_user_id);

  const platform = detectPlatform(bodyParams, req.headers);

  const customEvents = extractCustomEvents(bodyParams);

  if (customEvents.length === 0) {
    const eventName = stringOf(bodyParams.event) || deriveEventNameFromPath(path) || "activities";
    const cleanedParams = sanitizeParams(bodyParams);
    return [
      makeEvent(req, eventName, cleanedParams, platform, advertisingId, pseudoId, bodyText)
    ];
  }

  return customEvents.map((evt) => {
    const eventName = String(evt._eventName || "custom_event");
    const params: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(evt)) {
      if (k === "_eventName") continue;
      params[k] = coerceMaybeNumber(v);
    }

    const valueToSum = evt._valueToSum !== undefined ? Number(evt._valueToSum) : undefined;
    const currency = (evt.fb_currency || evt.currency) as string | undefined;

    const revenue =
      valueToSum !== undefined && !Number.isNaN(valueToSum) && typeof currency === "string"
        ? { value: valueToSum, currency }
        : undefined;

    return {
      id: nanoid(8),
      vendor: "facebook" as const,
      event: eventName,
      timestamp: req.capturedAt,
      receivedAt: req.capturedAt,
      params,
      user: advertisingId || pseudoId ? { advertisingId, pseudoId } : undefined,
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
      source: "proxy" as const
    };
  });
}

// --- helpers --------------------------------------------------------------

function classifyConfigEndpoint(path: string): string | null {
  if (path.includes("/ios_skadnetwork_conversion_config")) return "config:skadnetwork_conversion";
  if (path.includes("/server_domain_infos")) return "config:server_domain_infos";
  if (path.includes("/model_asset")) return "config:model_asset";
  if (path.includes("/cloudbridge_settings")) return "config:cloudbridge_settings";
  // SDK probes the bare app-id and api-version endpoints for connectivity.
  if (/^\/v\d+\.\d+\/?$/.test(path)) return "config:probe_version";
  if (/^\/v\d+\.\d+\/\d+\/?$/.test(path)) return "config:probe_app_id";
  return null;
}

function deriveEventNameFromPath(path: string): string | null {
  // /v17.0/1214364280593764/activities → "activities"
  const m = path.match(/\/v\d+\.\d+\/\d+\/([A-Za-z_]+)/);
  if (m) return m[1] ?? null;
  return null;
}

function extractCustomEvents(bodyParams: Record<string, unknown>): Array<Record<string, unknown>> {
  const raw = bodyParams.custom_events;
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as Array<Record<string, unknown>>;
    } catch {
      /* not parseable JSON */
    }
  }
  return [];
}

function sanitizeParams(input: Record<string, unknown>): Record<string, unknown> {
  // Keep only printable string keys + non-binary values. Stops the live UI
  // from rendering rows of replacement-char garbage when the body wasn't
  // truly form-encoded.
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!isPrintableKey(k)) continue;
    if (typeof v === "string" && isLikelyBinary(v)) {
      out[k] = `[binary ${v.length} chars]`;
      continue;
    }
    out[k] = coerceMaybeNumber(v);
  }
  return out;
}

function isPrintableKey(k: string): boolean {
  if (!k || k.length > 80) return false;
  return /^[A-Za-z0-9_\-\.\[\]]+$/.test(k);
}

function isLikelyBinary(s: string): boolean {
  if (!s) return false;
  const sample = s.slice(0, 256);
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    // Control chars except tab/lf/cr, plus the Unicode replacement char.
    if (c === 0xfffd) bad++;
    else if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) bad++;
  }
  return bad / Math.max(1, sample.length) > 0.05;
}

function detectPlatform(
  bodyParams: Record<string, unknown>,
  headers: Record<string, string>
): "android" | "ios" | undefined {
  const extinfoRaw = bodyParams.extinfo;
  if (typeof extinfoRaw === "string" && extinfoRaw.startsWith("[")) {
    try {
      const arr = JSON.parse(extinfoRaw);
      if (Array.isArray(arr) && arr.length > 0) {
        const p = String(arr[0]).toLowerCase();
        if (p.startsWith("a")) return "android";
        if (p.startsWith("i")) return "ios";
      }
    } catch {
      /* keep going — try UA */
    }
  }
  const ua = (pickHeader(headers, "user-agent") ?? "").toLowerCase();
  if (ua.includes("android")) return "android";
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod") || ua.includes("cfnetwork")) {
    return "ios";
  }
  return undefined;
}

function makeEvent(
  req: CapturedRequest,
  eventName: string,
  params: Record<string, unknown>,
  platform?: "android" | "ios",
  advertisingId?: string,
  pseudoId?: string,
  bodyText?: string
): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "facebook",
    event: eventName,
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params,
    user: advertisingId || pseudoId ? { advertisingId, pseudoId } : undefined,
    device: platform ? { platform } : undefined,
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

function bodyAsText(buf: Buffer): string | undefined {
  try {
    return buf.toString("utf8");
  } catch {
    return undefined;
  }
}

function pickHeader(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function parseBody(body: string): Record<string, unknown> {
  const trimmed = body.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* not JSON — try form */
    }
  }
  const out: Record<string, unknown> = {};
  for (const pair of body.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq < 0) {
      const k = safeDecode(pair);
      if (k) out[k] = "";
      continue;
    }
    const k = safeDecode(pair.slice(0, eq));
    const v = safeDecode(pair.slice(eq + 1));
    out[k] = v;
  }
  return out;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function stringOf(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function coerceMaybeNumber(v: unknown): unknown {
  if (typeof v !== "string") return v;
  if (v === "") return v;
  // Don't coerce strings that just happen to start with a digit (item ids).
  if (!/^-?\d+(\.\d+)?$/.test(v)) return v;
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}
