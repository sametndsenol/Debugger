import { nanoid } from "nanoid";
import type { NormalizedEvent } from "./normalized-event.js";

/**
 * Debug-only fallback: the in-app DebugAnalyticsAdapter logs lines like
 *   ANALYTICS_TEST {"event":"purchase","params":{"value":499.99,"currency":"TRY"},"timestamp":1716040000}
 * Adb logcat lines are captured by the device manager and forwarded here for parse.
 */
export function normalizeLogcatLine(line: string, tag: string, capturedAt: string): NormalizedEvent | null {
  const marker = ` ${tag} `;
  const idx = line.indexOf(marker);
  let payload: string;
  if (idx >= 0) {
    payload = line.slice(idx + marker.length).trim();
  } else if (line.trim().startsWith("{")) {
    payload = line.trim();
  } else if (line.trim().startsWith(tag)) {
    payload = line.trim().slice(tag.length).trim();
  } else {
    return null;
  }

  const jsonStart = payload.indexOf("{");
  if (jsonStart < 0) return null;
  const jsonText = payload.slice(jsonStart);

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;

  const root = parsed as Record<string, unknown>;
  const eventName = typeof root.event === "string" ? root.event : undefined;
  if (!eventName) return null;

  const params = (root.params ?? root.parameters ?? {}) as Record<string, unknown>;
  const vendor = (typeof root.vendor === "string"
    ? root.vendor.toLowerCase()
    : "firebase") as NormalizedEvent["vendor"];

  const timestamp =
    typeof root.timestamp === "number"
      ? new Date(root.timestamp).toISOString()
      : typeof root.timestamp === "string"
        ? root.timestamp
        : capturedAt;

  return {
    id: nanoid(8),
    vendor: vendor === "firebase" || vendor === "ga4" || vendor === "adjust" || vendor === "appsflyer" ? vendor : "unknown",
    event: eventName,
    timestamp,
    receivedAt: capturedAt,
    params,
    raw: {
      method: "LOGCAT",
      url: `logcat://${tag}`,
      headers: {},
      bodyText: jsonText
    },
    source: "logcat"
  };
}
