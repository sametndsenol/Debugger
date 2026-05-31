import { describe, it, expect } from "vitest";
import { detectVendor, allHostPatterns } from "../../src/normalizers/endpoints.js";

describe("detectVendor", () => {
  it("maps known URLs to the right vendor", () => {
    expect(detectVendor("https://app-measurement.com/a")).toBe("firebase");
    expect(detectVendor("https://www.google-analytics.com/g/collect")).toBe("ga4");
    expect(detectVendor("https://app.adjust.com/event")).toBe("adjust");
    expect(detectVendor("https://app.appsflyer.com/x")).toBe("appsflyer");
    expect(detectVendor("https://graph.facebook.com/v14.0/12345/activities")).toBe("facebook");
    expect(detectVendor("https://analytics.tiktok.com/api/v2/app/batch/")).toBe("tiktok");
    expect(detectVendor("https://business-api.tiktok.com/open_api/v1.3/event/track/")).toBe("tiktok");
    expect(detectVendor("https://example.com/random")).toBe("unknown");
  });

  it("merges extra hosts uniquely", () => {
    const list = allHostPatterns(["custom-analytics.com", "app-measurement.com"]);
    const counts = list.filter((p) => p === "app-measurement.com").length;
    expect(counts).toBe(1);
    expect(list).toContain("custom-analytics.com");
  });
});
