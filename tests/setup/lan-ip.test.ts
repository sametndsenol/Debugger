import { describe, it, expect } from "vitest";
import { detectLanIps, pickPrimaryLanIp } from "../../src/setup/lan-ip.js";

describe("lan-ip", () => {
  it("returns an array (may be empty on isolated CI but always an array)", () => {
    const list = detectLanIps();
    expect(Array.isArray(list)).toBe(true);
    for (const ip of list) {
      expect(ip.address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      expect(ip.address.startsWith("169.254.")).toBe(false);
      expect(typeof ip.iface).toBe("string");
      expect(typeof ip.isPreferred).toBe("boolean");
    }
  });

  it("primary IP, if present, sorts preferred above virtual", () => {
    const list = detectLanIps();
    if (list.length < 2) return;
    const ranks = list.map((l) => (l.isPreferred ? 1 : 0));
    for (let i = 0; i < ranks.length - 1; i += 1) {
      expect(ranks[i]!).toBeGreaterThanOrEqual(ranks[i + 1]!);
    }
  });

  it("pickPrimaryLanIp returns the first entry or null", () => {
    const primary = pickPrimaryLanIp();
    const list = detectLanIps();
    if (list.length === 0) {
      expect(primary).toBeNull();
    } else {
      expect(primary).toEqual(list[0]);
    }
  });
});
