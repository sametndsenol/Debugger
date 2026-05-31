import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";

/**
 * GA4 /g/collect and /mp/collect ingest events via querystring:
 *   en=event_name
 *   ep.<param>=string
 *   epn.<param>=number
 *   up.<user_prop>=string
 *
 * Batched requests repeat `en` for each event in the batch — each
 * subsequent event reuses the prior payload's session/client params.
 * /mp/collect requests put the events JSON in the body instead.
 */
export function normalizeGa4(req: CapturedRequest): NormalizedEvent[] {
  const isMeasurementProtocol = req.url.includes("/mp/collect");
  if (isMeasurementProtocol) {
    return normalizeMpCollect(req);
  }
  return normalizeGCollect(req);
}

function normalizeGCollect(req: CapturedRequest): NormalizedEvent[] {
  const events = expandQueryEvents(req.query);
  if (events.length === 0) return [];

  return events.map((evt) =>
    buildEvent(req, evt.event, evt.params, {
      pseudoId: typeof req.query.cid === "string" ? req.query.cid : undefined,
      sessionId: typeof req.query.sid === "string" ? req.query.sid : undefined
    })
  );
}

function normalizeMpCollect(req: CapturedRequest): NormalizedEvent[] {
  if (!req.bodyBase64) return [];
  const bodyText = Buffer.from(req.bodyBase64, "base64").toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const root = parsed as Record<string, unknown>;
  const events = Array.isArray(root.events) ? (root.events as Record<string, unknown>[]) : [];

  return events
    .filter((e) => typeof e.name === "string")
    .map((e) => {
      const params = (e.params ?? e.parameters ?? {}) as Record<string, unknown>;
      return buildEvent(req, String(e.name), params, {
        pseudoId: typeof root.client_id === "string" ? root.client_id : undefined,
        userId: typeof root.user_id === "string" ? root.user_id : undefined
      });
    });
}

function expandQueryEvents(query: Record<string, string | string[]>): Array<{ event: string; params: Record<string, unknown> }> {
  const enRaw = query.en;
  const names = Array.isArray(enRaw) ? enRaw : enRaw !== undefined ? [enRaw] : [];
  if (names.length === 0) return [];

  return names.map((name, idx) => {
    const params: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(query)) {
      if (key === "en") continue;
      const pick = Array.isArray(value) ? value[idx] ?? value[0] : value;
      if (pick === undefined) continue;
      if (key.startsWith("ep.")) {
        params[key.slice(3)] = pick;
      } else if (key.startsWith("epn.")) {
        const n = Number(pick);
        params[key.slice(4)] = Number.isNaN(n) ? pick : n;
      } else if (key.startsWith("up.")) {
        params[`user_${key.slice(3)}`] = pick;
      } else if (key === "tid" || key === "cid" || key === "sid") {
        params[key] = pick;
      }
    }
    return { event: String(name), params };
  });
}

function buildEvent(
  req: CapturedRequest,
  event: string,
  params: Record<string, unknown>,
  ids: { pseudoId?: string; userId?: string; sessionId?: string }
): NormalizedEvent {
  const value = typeof params.value === "number" ? (params.value as number) : undefined;
  const currency =
    typeof params.currency === "string" ? (params.currency as string) : undefined;

  return {
    id: nanoid(8),
    vendor: "ga4",
    event,
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params,
    user: {
      ...(ids.userId ? { id: ids.userId } : {}),
      ...(ids.pseudoId ? { pseudoId: ids.pseudoId } : {})
    },
    revenue: value !== undefined && currency !== undefined ? { value, currency } : undefined,
    raw: {
      method: req.method,
      url: req.url,
      host: req.host,
      path: req.path,
      headers: req.headers,
      bodyBase64: req.bodyBase64
    },
    source: "proxy"
  };
}
