import { sign as edSign, verify as edVerify, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import type { LicenseTier } from "./license-manager.js";

/**
 * Offline, unforgeable license keys (Ed25519).
 *
 * A license is a compact token `base64url(payloadJSON).base64url(signature)`.
 * The app ships ONLY the public key (below) and verifies signatures locally —
 * no server, works offline, and cannot be forged without the private signing
 * key (which never leaves the issuer's machine and is never committed).
 *
 * The payload encodes the tier (+ optional email/expiry), so a user cannot
 * self-upgrade by editing license.json: only a properly signed key unlocks a
 * tier. `readLicense()` trusts the signed tier, not the stored one.
 *
 * Issue keys with `scripts/issue-license.mjs` using the private key.
 */

// Public verification key. Safe to embed/commit — it can only VERIFY, not sign.
export const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAV5KXPsJBd3KHBBqvdc4KfrtRsy5Bx2j/2d3TI0A2RcM=
-----END PUBLIC KEY-----
`;

export type LicensePayload = {
  /** Unlocked tier. */
  tier: LicenseTier;
  /** Optional licensee email (display + light binding). */
  email?: string;
  /** Issued-at, epoch seconds. */
  iat: number;
  /** Expiry, epoch seconds. Omitted = perpetual. */
  exp?: number;
};

export type VerifyResult =
  | { valid: true; payload: LicensePayload }
  | { valid: false; reason: string };

function b64urlEncode(buf: Buffer): string {
  return buf.toString("base64url");
}

/** Sign a payload into a license token. Used by the issuer CLI (needs the private key). */
export function signLicense(payload: LicensePayload, privateKeyPem: string): string {
  const key = createPrivateKey(privateKeyPem);
  const body = b64urlEncode(Buffer.from(JSON.stringify(payload), "utf8"));
  const sig = edSign(null, Buffer.from(body, "utf8"), key);
  return `${body}.${b64urlEncode(sig)}`;
}

/** Verify a license token against the embedded (or provided) public key. */
export function verifyLicense(token: string, publicKeyPem: string = LICENSE_PUBLIC_KEY_PEM): VerifyResult {
  const trimmed = (token ?? "").trim();
  if (!trimmed) return { valid: false, reason: "boş key" };
  const dot = trimmed.indexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) return { valid: false, reason: "geçersiz format" };
  const body = trimmed.slice(0, dot);
  const sigPart = trimmed.slice(dot + 1);

  let pub: KeyObject;
  try {
    pub = createPublicKey(publicKeyPem);
  } catch {
    return { valid: false, reason: "public key okunamadı" };
  }

  let ok = false;
  try {
    ok = edVerify(null, Buffer.from(body, "utf8"), pub, Buffer.from(sigPart, "base64url"));
  } catch {
    return { valid: false, reason: "imza doğrulanamadı" };
  }
  if (!ok) return { valid: false, reason: "imza geçersiz (key sahte veya bozuk)" };

  let payload: LicensePayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as LicensePayload;
  } catch {
    return { valid: false, reason: "payload çözülemedi" };
  }

  if (payload.tier !== "free" && payload.tier !== "pro" && payload.tier !== "ai") {
    return { valid: false, reason: "geçersiz tier" };
  }
  if (typeof payload.exp === "number" && payload.exp > 0) {
    const now = Math.floor(Date.now() / 1000);
    if (now > payload.exp) return { valid: false, reason: "key süresi dolmuş" };
  }
  return { valid: true, payload };
}
