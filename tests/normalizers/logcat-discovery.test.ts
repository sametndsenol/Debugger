import { describe, it, expect } from "vitest";
import { classifyLogcatLine } from "../../src/normalizers/logcat-discovery.js";

const AT = "2026-06-01T10:00:00.000Z";

describe("classifyLogcatLine (discovery mode)", () => {
  it("structures a Firebase FA event line", () => {
    const line = "06-01 10:00:00.0 V/FA-SVC( 1): Logging event: origin=app,name=purchase,params=Bundle[{value=10}]";
    const evt = classifyLogcatLine(line, AT)!;
    expect(evt.vendor).toBe("firebase");
    expect(evt.event).toBe("purchase");
    expect(evt.params.value).toBe(10);
  });

  it("flags an Adjust line and pulls the event token", () => {
    const line = "06-01 10:00:01.0 I/Adjust( 1): Event tracked event_token=abc123";
    const evt = classifyLogcatLine(line, AT)!;
    expect(evt.vendor).toBe("adjust");
    expect(evt.event).toBe("event:abc123");
    expect(typeof evt.params.raw).toBe("string");
  });

  it("flags an Adjust line by callback_params even without the tag", () => {
    const line = "06-01 10:00:02.0 V/Something( 1): ... callback_params {\"order\":\"1\"} ...";
    const evt = classifyLogcatLine(line, AT)!;
    expect(evt.vendor).toBe("adjust");
  });

  it("flags an AppsFlyer line (version-suffixed tag)", () => {
    const line = "06-01 10:00:03.0 D/AppsFlyer_6.12.2( 1): call =https://...";
    const evt = classifyLogcatLine(line, AT)!;
    expect(evt.vendor).toBe("appsflyer");
  });

  it("ignores unrelated noise", () => {
    expect(classifyLogcatLine("06-01 10:00:04.0 D/ActivityManager( 1): Start proc", AT)).toBeNull();
  });
});
