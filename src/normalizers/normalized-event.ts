export type Vendor = "firebase" | "ga4" | "adjust" | "appsflyer" | "facebook" | "tiktok" | "insider" | "amplitude" | "dataroid" | "unknown";

export type NormalizedEvent = {
  id: string;
  vendor: Vendor;
  event: string;
  timestamp: string;
  receivedAt: string;
  params: Record<string, unknown>;
  user?: {
    id?: string;
    pseudoId?: string;
    advertisingId?: string;
  };
  device?: {
    platform?: "android" | "ios";
    model?: string;
    osVersion?: string;
  };
  revenue?: {
    value?: number;
    currency?: string;
  };
  raw: {
    method: string;
    url: string;
    host?: string;
    path?: string;
    headers: Record<string, string>;
    bodyBase64?: string;
    bodyText?: string;
  };
  source: "proxy" | "logcat";
};

export type CapturedRequest = {
  capturedAt: string;
  method: string;
  url: string;
  host?: string;
  path?: string;
  headers: Record<string, string>;
  query: Record<string, string | string[]>;
  bodyBase64?: string;
  bodyEncoding?: "base64";
  /** Server reply, captured on the mitmproxy `response` hook. Present for most
   *  flows; absent when the request errored before a response arrived. */
  statusCode?: number;
  responseHeaders?: Record<string, string>;
  /** Response body, base64-encoded and content-decoded (gzip/br removed).
   *  Adjust's /attribution result lives here. */
  responseBodyBase64?: string;
};
