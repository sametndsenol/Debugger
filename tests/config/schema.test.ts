import { describe, it, expect } from "vitest";
import { ConfigSchema } from "../../src/config/schema.js";

describe("ConfigSchema", () => {
  it("applies defaults around a minimal android.packageName", () => {
    const parsed = ConfigSchema.parse({ android: { packageName: "com.example.app" } });
    expect(parsed.proxy.host).toBe("127.0.0.1");
    expect(parsed.proxy.port).toBe(2000);
    expect(parsed.capture.vendors).toEqual(["firebase", "ga4", "adjust"]);
    expect(parsed.reports.html).toBe(true);
    expect(parsed.setup.webPort).toBe(9080);
    expect(parsed.setup.bindHost).toBe("0.0.0.0");
    expect(parsed.setup.deepLinkScheme).toBe("analytics-test");
  });

  it("rejects unknown top-level keys", () => {
    const result = ConfigSchema.safeParse({
      android: { packageName: "x" },
      bogus: true
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing packageName", () => {
    const result = ConfigSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});
