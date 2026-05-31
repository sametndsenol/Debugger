import { describe, it, expect } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { signLicense, verifyLicense, type LicensePayload } from "../../src/license/license-key.js";

function keypair() {
  return generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
}

const now = Math.floor(Date.now() / 1000);

describe("license-key (Ed25519)", () => {
  it("verifies a properly signed key and returns the payload", () => {
    const { publicKey, privateKey } = keypair();
    const payload: LicensePayload = { tier: "ai", email: "a@b.com", iat: now, exp: now + 86400 };
    const token = signLicense(payload, privateKey);
    const r = verifyLicense(token, publicKey);
    expect(r.valid).toBe(true);
    if (r.valid) {
      expect(r.payload.tier).toBe("ai");
      expect(r.payload.email).toBe("a@b.com");
    }
  });

  it("rejects a key signed by a different private key (forgery)", () => {
    const a = keypair();
    const b = keypair();
    const token = signLicense({ tier: "ai", iat: now }, a.privateKey);
    const r = verifyLicense(token, b.publicKey); // verify with the WRONG public key
    expect(r.valid).toBe(false);
    if (!r.valid) expect(r.reason).toMatch(/imza/i);
  });

  it("rejects a tampered payload (upgrade attempt)", () => {
    const { publicKey, privateKey } = keypair();
    const token = signLicense({ tier: "pro", iat: now }, privateKey);
    // Swap the payload to claim "ai" while keeping the old signature.
    const forgedBody = Buffer.from(JSON.stringify({ tier: "ai", iat: now }), "utf8").toString("base64url");
    const tampered = forgedBody + "." + token.split(".")[1];
    const r = verifyLicense(tampered, publicKey);
    expect(r.valid).toBe(false);
  });

  it("rejects an expired key", () => {
    const { publicKey, privateKey } = keypair();
    const token = signLicense({ tier: "ai", iat: now - 100000, exp: now - 10 }, privateKey);
    const r = verifyLicense(token, publicKey);
    expect(r.valid).toBe(false);
    if (!r.valid) expect(r.reason).toMatch(/dol/i);
  });

  it("accepts a perpetual key (no exp)", () => {
    const { publicKey, privateKey } = keypair();
    const token = signLicense({ tier: "pro", iat: now }, privateKey);
    expect(verifyLicense(token, publicKey).valid).toBe(true);
  });

  it("rejects malformed tokens", () => {
    const { publicKey } = keypair();
    expect(verifyLicense("", publicKey).valid).toBe(false);
    expect(verifyLicense("not-a-token", publicKey).valid).toBe(false);
    expect(verifyLicense("only.", publicKey).valid).toBe(false);
  });
});
