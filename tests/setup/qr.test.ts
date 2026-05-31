import { describe, it, expect } from "vitest";
import { renderQr, renderQrTerminal } from "../../src/setup/qr.js";

describe("qr", () => {
  it("renders terminal QR (non-empty unicode block art)", async () => {
    const out = await renderQrTerminal("https://example.com");
    expect(out.length).toBeGreaterThan(50);
    expect(out).toMatch(/[▀-▟█]/);
  });

  it("renders dataUrl + svg + terminal together", async () => {
    const f = await renderQr("analytics-test://debug?proxyHost=192.168.1.1&proxyPort=8080");
    expect(f.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(f.svg.startsWith("<svg")).toBe(true);
    expect(f.terminal.length).toBeGreaterThan(0);
  });
});
