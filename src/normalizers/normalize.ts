import { nanoid } from "nanoid";
import type { CapturedRequest, NormalizedEvent } from "./normalized-event.js";
import { detectVendor } from "./endpoints.js";
import { normalizeFirebase } from "./firebase-normalizer.js";
import { normalizeGa4 } from "./ga4-normalizer.js";
import { normalizeAdjust } from "./adjust-normalizer.js";
import { normalizeFacebook } from "./facebook-normalizer.js";
import { normalizeTikTok } from "./tiktok-normalizer.js";
import { normalizeAppsFlyer } from "./appsflyer-normalizer.js";
import { normalizeInsider } from "./insider-normalizer.js";
import { normalizeAmplitude } from "./amplitude-normalizer.js";
import { normalizeDataroid } from "./dataroid-normalizer.js";

export type NormalizeOptions = {
  includeUnknown?: boolean;
};

export function normalizeRequest(
  req: CapturedRequest,
  opts: NormalizeOptions = {}
): NormalizedEvent[] {
  const vendor = detectVendor(req.url);
  switch (vendor) {
    case "firebase":
      return normalizeFirebase(req);
    case "ga4":
      return normalizeGa4(req);
    case "adjust":
      return normalizeAdjust(req);
    case "appsflyer":
      return normalizeAppsFlyer(req);
    case "facebook":
      return normalizeFacebook(req);
    case "tiktok":
      return normalizeTikTok(req);
    case "insider":
      return normalizeInsider(req);
    case "amplitude":
      return normalizeAmplitude(req);
    case "dataroid":
      return normalizeDataroid(req);
    default:
      if (opts.includeUnknown) {
        return [makeStubEvent(req, "unknown")];
      }
      return [];
  }
}

export function normalizeRequests(
  reqs: CapturedRequest[],
  opts: NormalizeOptions = {}
): NormalizedEvent[] {
  return reqs.flatMap((r) => normalizeRequest(r, opts));
}

function makeStubEvent(req: CapturedRequest, vendor: NormalizedEvent["vendor"]): NormalizedEvent {
  return {
    id: nanoid(8),
    vendor,
    event: "unparsed",
    timestamp: req.capturedAt,
    receivedAt: req.capturedAt,
    params: {},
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
