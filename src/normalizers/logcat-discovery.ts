import { nanoid } from "nanoid";
import type { NormalizedEvent, Vendor } from "./normalized-event.js";
import { normalizeFirebaseLogcatLine } from "./firebase-logcat-normalizer.js";

/**
 * Discovery-mode classifier for FULL (untagged) logcat. We can't rely on a
 * fixed tag per SDK (AppsFlyer's tag carries its version, etc.), so we sniff
 * each line by content and surface anything that looks like analytics:
 *   - Firebase/GA4  -> fully structured (reuses the FA parser)
 *   - Adjust        -> best-effort: event token / message, raw line preserved
 *   - AppsFlyer     -> best-effort raw
 * Everything else returns null so the firehose doesn't flood the UI. The raw
 * line is always kept in `raw.bodyText` so we can refine parsers from real data.
 */
export function classifyLogcatLine(line: string, capturedAt: string): NormalizedEvent | null {
  // 1. Firebase / GA4 — the only one we parse into full structure.
  if (line.includes("Logging event")) {
    const fb = normalizeFirebaseLogcatLine(line, capturedAt);
    if (fb) return fb;
  }

  // 2. Adjust. Tag is a stable "Adjust"; verbose builds also print event_token
  //    / callback_params / "Event tracked". Best-effort until we see real logs.
  if (/\/Adjust[\s(:]/.test(line) || /\bevent_token\b|\bcallback_params\b/.test(line)) {
    return rawEvent("adjust", adjustEventName(line), line, capturedAt);
  }

  // 3. AppsFlyer. Tag is version-suffixed (AppsFlyer_6.x.x) so match the stem.
  if (/\/AppsFlyer/i.test(line) || /\bAppsFlyer\b/.test(line)) {
    return rawEvent("appsflyer", "appsflyer-log", line, capturedAt);
  }

  return null;
}

function adjustEventName(line: string): string {
  const tok = line.match(/event_token[=:\s"']+([A-Za-z0-9]+)/);
  if (tok) return `event:${tok[1]}`;
  if (/Event tracked/i.test(line)) return "Event tracked";
  if (/Session tracked/i.test(line)) return "Session tracked";
  return "adjust-log";
}

function rawEvent(vendor: Vendor, event: string, line: string, capturedAt: string): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor,
    event,
    timestamp: capturedAt,
    receivedAt: capturedAt,
    params: { raw: messageOf(line) },
    raw: { method: "LOGCAT", url: `logcat://${vendor}`, headers: {}, bodyText: line.trim() },
    source: "logcat"
  };
}

/** Strip the `MM-DD HH:MM:SS.mmm P/Tag( pid):` prefix to keep just the message. */
function messageOf(line: string): string {
  const m = line.match(/^\d{2}-\d{2}\s[\d:.]+\s+[A-Z]\/[^:]+:\s?(.*)$/);
  return (m ? m[1]! : line).trim();
}
