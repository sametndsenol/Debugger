import { nanoid } from "nanoid";
import type { NormalizedEvent } from "./normalized-event.js";

/**
 * Parses native Firebase/GA4 Analytics verbose logcat lines into NormalizedEvents.
 *
 * Enabled on-device (no app changes, any Android version, no proxy/cert) via:
 *   adb shell setprop debug.firebase.analytics.app <pkg>
 *   adb shell setprop log.tag.FA VERBOSE
 *   adb shell setprop log.tag.FA-SVC VERBOSE
 *   adb logcat -v time -s FA FA-SVC
 *
 * The Firebase SDK then prints every event under the FA / FA-SVC tags like:
 *   06-01 10:20:30.123 V/FA-SVC( 1234): Logging event: origin=app,name=view_item,
 *     params=Bundle[{item_name=Shoes, firebase_event_origin(_o)=app,
 *     firebase_screen_class(_sc)=LoginActivity, item_category=Footwear}]
 *
 * We pull out the event name and the Bundle params. Firebase appends an internal
 * short-code in parens to names/keys (e.g. `screen_view(_vs)`, `..._origin(_o)`);
 * we keep the human-readable part and drop the `(_xx)` suffix.
 */
export function normalizeFirebaseLogcatLine(
  line: string,
  capturedAt: string
): NormalizedEvent | null {
  // Only "Logging event" lines carry a full event + params payload. Other FA
  // lines (uploads, scheduling, connection) are noise for our purpose.
  const evtIdx = line.indexOf("Logging event");
  if (evtIdx < 0) return null;
  const rest = line.slice(evtIdx);

  const nameMatch = rest.match(/name=([^,]+?)(?:,|\s*$)/);
  if (!nameMatch) return null;
  const event = stripShortCode(nameMatch[1]!.trim());
  if (!event) return null;

  const params = parseBundle(rest);

  return {
    id: nanoid(8),
    vendor: "firebase",
    event,
    timestamp: capturedAt,
    receivedAt: capturedAt,
    params,
    raw: {
      method: "LOGCAT",
      url: "logcat://FA",
      headers: {},
      bodyText: rest.trim()
    },
    source: "logcat"
  };
}

/** Drop Firebase's internal `(_xx)` short-code suffix: `screen_view(_vs)` -> `screen_view`. */
function stripShortCode(s: string): string {
  return s.replace(/\(_[^)]*\)\s*$/, "").trim();
}

/**
 * Extract and parse the top-level `Bundle[{ k=v, k2=v2 }]` blob into a clean
 * object. Nested bundles and lists are parsed recursively so e-commerce params
 * like `items=[Bundle[{item_name=…, price=899.99}]]` become a real array of
 * objects (matching the structured shape the GA4/iOS path produces) instead of
 * a raw `Bundle[{…}]` string. Returns {} when there is no bundle.
 */
function parseBundle(text: string): Record<string, unknown> {
  const start = text.indexOf("Bundle[{");
  if (start < 0) return {};
  const inner = extractBalanced(text, start + "Bundle[{".length);
  if (inner === null) return {};
  return parseKeyVals(inner);
}

/** Parse `k=v, k2=v2` pairs (already-extracted bundle inner) into an object. */
function parseKeyVals(inner: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of splitTopLevel(inner)) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const key = stripShortCode(pair.slice(0, eq).trim());
    if (!key) continue;
    out[key] = parseValue(pair.slice(eq + 1).trim());
  }
  return out;
}

/** Recursively parse a bundle value: nested Bundle -> object, [..] -> array,
 *  otherwise a coerced scalar. */
function parseValue(raw: string): unknown {
  const v = raw.trim();
  if (v.startsWith("Bundle[{")) {
    const inner = extractBalanced(v, "Bundle[{".length);
    return inner === null ? v : parseKeyVals(inner);
  }
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (inner === "") return [];
    return splitTopLevel(inner).map((el) => parseValue(el.trim()));
  }
  return coerce(v);
}

/** Return the substring up to the `}]` that closes the opening `Bundle[{`,
 *  accounting for nested `[`/`]` and `{`/`}` so inner bundles don't end it early. */
function extractBalanced(text: string, from: number): string | null {
  let depthCurly = 1; // we already consumed the opening "{"
  let depthSquare = 1; // and the opening "["
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depthCurly++;
    else if (c === "}") {
      depthCurly--;
      if (depthCurly === 0) {
        // Expect a closing "]" right after the matching "}".
        return text.slice(from, i);
      }
    } else if (c === "[") depthSquare++;
    else if (c === "]") depthSquare--;
  }
  return null;
}

/** Split on commas that are not inside a nested [...] or {...}. */
function splitTopLevel(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let buf = "";
  for (const c of inner) {
    if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) {
      parts.push(buf);
      buf = "";
    } else {
      buf += c;
    }
  }
  if (buf.trim().length > 0) parts.push(buf);
  return parts;
}

/** Coerce a Bundle scalar to number when it looks numeric; otherwise keep the string. */
function coerce(v: string): unknown {
  if (v === "") return "";
  // Integers and decimals (incl. negatives). Avoid coercing things like "1_2".
  if (/^-?\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return v;
}
