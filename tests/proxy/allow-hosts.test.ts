import { describe, expect, it } from "vitest";
import { analyticsAllowHostsRegex } from "../../src/proxy/mitmproxy-runner.js";

describe("analyticsAllowHostsRegex (bank mode)", () => {
  const rx = new RegExp(analyticsAllowHostsRegex(["api.netmera.com"]), "i");

  it("intercepts analytics hosts and their subdomains, with or without port", () => {
    expect(rx.test("app-measurement.com:443")).toBe(true);
    expect(rx.test("region1.app-measurement.com")).toBe(true);
    expect(rx.test("app.adjust.com:443")).toBe(true);
    expect(rx.test("www.google-analytics.com:443")).toBe(true); // from ssl.google-analytics.com? no: google-analytics.com host part
    expect(rx.test("api.netmera.com:443")).toBe(true); // extraHosts
  });

  it("intercepts self-hosted Dataroid on the bank's own domain", () => {
    expect(rx.test("dataroid.examplebank.com.tr:443")).toBe(true);
    expect(rx.test("examplebank-dataroid-collector.com:443")).toBe(true);
  });

  it("leaves the app's own (pinned) hosts alone", () => {
    expect(rx.test("mobile.examplebank.com.tr:443")).toBe(false);
    expect(rx.test("notadjust.com:443")).toBe(false);
    expect(rx.test("app-measurement.com.evil.tr:443")).toBe(false);
  });
});
