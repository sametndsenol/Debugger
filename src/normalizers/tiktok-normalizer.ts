import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * TikTok SDK and Events API normalizer.
 * Handles:
 * - https://analytics.tiktok.com/api/v2/app/batch/ (POST, JSON)
 * - https://business-api.tiktok.com/open_api/v1.3/event/track/ (POST, JSON)
 */
export function normalizeTikTok(req: CapturedRequest): NormalizedEvent[] {
  const bodyText = decodeBody(req);
  const body = parseJsonBody(bodyText);

  if (!body) {
    return [makeStubEvent(req, bodyText)];
  }

  // Determine list of events
  let eventsList: any[] = [];
  if (Array.isArray(body.events)) {
    eventsList = body.events;
  } else if (Array.isArray(body)) {
    eventsList = body;
  } else if (typeof body.event === "string") {
    eventsList = [body];
  }

  // Extract global metadata for fallback
  const context = body.context || {};
  const globalUser = body.user || {};
  const globalDevice = body.device || context.device || {};

  if (eventsList.length === 0) {
    return [makeStubEvent(req, bodyText)];
  }

  return eventsList.map((evt) => {
    const eventName = String(evt.event || evt.event_name || "unknown");
    const eventTime = evt.timestamp || evt.event_time || req.capturedAt;
    
    // Properties mapping
    const properties = evt.properties || evt.custom_data || {};
    const params: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(properties)) {
      params[k] = coerceMaybeNumber(v);
    }
    // Mix in other root properties from event item itself that are not metadata
    for (const [k, v] of Object.entries(evt)) {
      if (["event", "event_name", "timestamp", "event_time", "properties", "custom_data", "user", "context"].includes(k)) continue;
      if (!(k in params)) params[k] = coerceMaybeNumber(v);
    }

    // User identifiers (advertising ID / IDFA / GAID / external ID)
    const evtUser = evt.user || {};
    const advertisingId = 
      evtUser.advertising_id || 
      evtUser.idfa || 
      evtUser.gaid || 
      globalUser.advertising_id || 
      globalUser.idfa || 
      globalUser.gaid || 
      globalDevice.advertising_id || 
      globalDevice.idfa || 
      globalDevice.gaid || 
      undefined;

    const pseudoId = 
      evtUser.external_id || 
      globalUser.external_id || 
      evtUser.anonymous_id || 
      globalUser.anonymous_id || 
      undefined;

    const user: NormalizedEvent["user"] = (advertisingId || pseudoId)
      ? { advertisingId, pseudoId }
      : undefined;

    // Device / Platform info
    let platform: "android" | "ios" | undefined = undefined;
    const osType = String(evt.platform || evt.os || globalDevice.platform || globalDevice.os || "").toLowerCase();
    if (osType.includes("android")) {
      platform = "android";
    } else if (osType.includes("ios") || osType.includes("iphone") || osType.includes("ipad")) {
      platform = "ios";
    }

    if (!platform) {
      const ua = (req.headers["user-agent"] ?? req.headers["User-Agent"] ?? "").toLowerCase();
      if (ua.includes("android")) {
        platform = "android";
      } else if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod") || ua.includes("cfnetwork")) {
        platform = "ios";
      }
    }

    // Revenue detection
    const value = params.value !== undefined ? Number(params.value) : undefined;
    const currency = params.currency;
    const revenue = (value !== undefined && !Number.isNaN(value) && typeof currency === "string")
      ? { value, currency }
      : undefined;

    return {
      id: nanoid(8),
      vendor: "tiktok",
      event: eventName,
      timestamp: formatTimestamp(eventTime),
      receivedAt: req.capturedAt,
      params,
      user,
      device: platform ? { platform } : undefined,
      revenue,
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
  });
}

function makeStubEvent(req: CapturedRequest, bodyText?: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor: "tiktok",
    event: "unknown",
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: {},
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

function formatTimestamp(t: any): string {
  if (!t) return new Date().toISOString();
  if (typeof t === "number") {
    // If Unix timestamp in seconds
    if (t < 9999999999) {
      return new Date(t * 1000).toISOString();
    }
    // If Unix timestamp in ms
    return new Date(t).toISOString();
  }
  if (typeof t === "string") {
    // Check if it's a numeric string
    const num = Number(t);
    if (!Number.isNaN(num)) {
      return formatTimestamp(num);
    }
    return t;
  }
  return String(t);
}

function pathOf(req: CapturedRequest): string {
  if (req.path) return req.path;
  try {
    return new URL(req.url).pathname;
  } catch {
    return "";
  }
}

function decodeBody(req: CapturedRequest): string | undefined {
  if (!req.bodyBase64) return undefined;
  return Buffer.from(req.bodyBase64, "base64").toString("utf8");
}

function parseJsonBody(body?: string): any {
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function coerceMaybeNumber(v: unknown): unknown {
  if (typeof v !== "string") return v;
  if (v === "") return v;
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}
