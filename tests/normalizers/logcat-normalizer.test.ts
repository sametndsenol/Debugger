import { describe, it, expect } from "vitest";
import { normalizeLogcatLine } from "../../src/normalizers/logcat-normalizer.js";

describe("normalizeLogcatLine", () => {
  it("parses a tagged JSON log line into a NormalizedEvent", () => {
    const line =
      "05-19 14:20:30.123 D ANALYTICS_TEST " +
      JSON.stringify({
        vendor: "firebase",
        event: "purchase",
        params: { value: 499.99, currency: "TRY" },
        timestamp: 1716040000000
      });
    const evt = normalizeLogcatLine(line, "ANALYTICS_TEST", "2026-05-19T11:20:30.000Z");
    expect(evt).not.toBeNull();
    expect(evt!.vendor).toBe("firebase");
    expect(evt!.event).toBe("purchase");
    expect(evt!.params.value).toBe(499.99);
    expect(evt!.source).toBe("logcat");
  });

  it("returns null when the tag isn't present or the JSON is invalid", () => {
    expect(normalizeLogcatLine("hello world", "ANALYTICS_TEST", "2026-05-19T00:00:00Z")).toBeNull();
    expect(
      normalizeLogcatLine("ANALYTICS_TEST not-json", "ANALYTICS_TEST", "2026-05-19T00:00:00Z")
    ).toBeNull();
  });
});
