import type { Vendor } from "./normalized-event.js";

export type VendorEndpoint = {
  vendor: Exclude<Vendor, "unknown">;
  patterns: string[];
};

export const VENDOR_ENDPOINTS: VendorEndpoint[] = [
  {
    vendor: "firebase",
    patterns: [
      "app-measurement.com",
      // iOS 14.5+ App Tracking Transparency proxy endpoints — Firebase
      // Analytics SDK uses these on modern iOS instead of app-measurement.com.
      // Discovered while debugging Defacto: events flow through here.
      "app-analytics-services.com",
      "app-analytics-services-att.com",
      "firebase-settings.crashlytics.com",
      "firebaseinstallations.googleapis.com",
      "firebaseremoteconfig.googleapis.com",
      "firebaselogging-pa.googleapis.com",
      "firebaselogging.googleapis.com",
      "crashlyticsreports-pa.googleapis.com"
    ]
  },
  {
    vendor: "ga4",
    patterns: [
      "google-analytics.com/g/collect",
      "google-analytics.com/g/s/collect",
      "google-analytics.com/mp/collect",
      "analytics.google.com/g/collect",
      "analytics.google.com/g/s/collect",
      "ssl.google-analytics.com"
    ]
  },
  {
    vendor: "adjust",
    patterns: ["adjust.com", "adjust.net.in", "adjust.world"]
  },
  {
    vendor: "appsflyer",
    patterns: [
      "appsflyer.com",                  // covers *.api{n}.appsflyer.com, launches.*, t.*, validate.*, gcdsdk.*, onelink-conv.*, etc.
      "appsflyersdk.com",
      "appsflyer-conv-a.akamaihd.net",
      "register.appsflyersdk.com"
    ]
  },
  {
    vendor: "facebook",
    patterns: [
      "graph.facebook.com",
      // Facebook SDK 14+ on mobile routes through ep1/ep2/etc. edge domains
      // (encrypted proxy endpoints). These carry the actual /activities calls.
      "ep1.facebook.com",
      "ep2.facebook.com",
      "ep3.facebook.com",
      "ep4.facebook.com"
    ]
  },
  {
    vendor: "tiktok",
    patterns: [
      "analytics.tiktok.com",
      "business-api.tiktok.com",
      // TikTok proxy domain (US edge for non-US users).
      "tiktokw.us",
      "log.byteoversea.com"
    ]
  },
  {
    vendor: "amplitude",
    patterns: [
      // HTTP V2 (api2/2/httpapi), legacy (/httpapi), EU (api.eu), batch (/batch),
      // and the newer SDK domains all live under amplitude.com / *.amplitude.com.
      "amplitude.com"
    ]
  },
  {
    vendor: "insider",
    patterns: [
      // Insider InOne mobile SDK. The event + identity traffic flows through
      // the mobile/unification subdomains; inicontent/inistatic carry
      // template assets (classified as config by the normalizer).
      "useinsider.com",
      "api.useinsider.com",
      "mobile.useinsider.com",
      "unification.useinsider.com",
      "inicontent.com"
    ]
  },
  {
    vendor: "dataroid",
    patterns: [
      // SaaS: <tenant>.api.dataroid.com. Banks often self-host on their own
      // domain (dataroid.<bank>…), so match the keyword, not a fixed host.
      "dataroid"
    ]
  }
];

export function detectVendor(url: string): Vendor {
  for (const e of VENDOR_ENDPOINTS) {
    for (const p of e.patterns) {
      if (url.includes(p)) return e.vendor;
    }
  }
  return "unknown";
}

export function allHostPatterns(extra: string[] = []): string[] {
  const out = new Set<string>();
  for (const e of VENDOR_ENDPOINTS) {
    for (const p of e.patterns) out.add(p);
  }
  for (const p of extra) out.add(p);
  return [...out];
}
