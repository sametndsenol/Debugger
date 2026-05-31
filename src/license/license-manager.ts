import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { verifyLicense } from "./license-key.js";

/**
 * Three-tier license model the desktop app gates behind:
 *
 *   free → live debug (unlimited events, all vendors parsed + grouped).
 *   pro  → free + CSV export, expectation YAML/JSON export.
 *   ai   → pro + spec-doc comparison ("upload my GTM/Analytics spec, tell
 *           me which events fired wrong").
 *
 * The license file lives at `~/.analytics-test/license.json` and is plain
 * text — this is a soft gate, not DRM. The point is to make the value of
 * each tier explicit to the user, not to stop a determined editor. A
 * signed-key flow can be layered on later without touching the consumers
 * of this module (the tier comparator is the only thing they read).
 */

export type LicenseTier = "free" | "pro" | "ai";

export type LicenseInfo = {
  tier: LicenseTier;
  email?: string;
  key?: string;
  issuedAt?: string;
  /** Expiry (ISO) derived from a signed key, if any. */
  expiresAt?: string;
  /** When a key is present but doesn't verify, why. */
  keyError?: string;
  source: "file" | "default" | "env";
};

const TIER_ORDER: Record<LicenseTier, number> = { free: 0, pro: 1, ai: 2 };

export function licenseDir(): string {
  return join(homedir(), ".analytics-test");
}

export function licenseFile(): string {
  return join(licenseDir(), "license.json");
}

export async function readLicense(): Promise<LicenseInfo> {
  // Env override for CI / tests / users who manage licensing externally.
  // Takes precedence over everything so a one-shot run can up/downgrade.
  const envTier = process.env.ANALYTICS_TEST_LICENSE_TIER;
  if (envTier === "free" || envTier === "pro" || envTier === "ai") {
    return { tier: envTier, source: "env" };
  }
  try {
    const buf = await readFile(licenseFile(), "utf8");
    const parsed = JSON.parse(buf) as Partial<LicenseInfo>;
    const key = typeof parsed.key === "string" ? parsed.key : undefined;
    const email = typeof parsed.email === "string" ? parsed.email : undefined;

    // The tier is NOT taken from the file's `tier` field (a user could just
    // edit it). It is derived ONLY from a cryptographically verified key.
    if (key) {
      const result = verifyLicense(key);
      if (result.valid) {
        return {
          tier: result.payload.tier,
          email: result.payload.email ?? email,
          key,
          expiresAt: result.payload.exp ? new Date(result.payload.exp * 1000).toISOString() : undefined,
          source: "file"
        };
      }
      // Present but invalid/expired → stay on free, surface why.
      return { tier: "free", email, key, keyError: result.reason, source: "file" };
    }
    return { tier: "free", email, source: "file" };
  } catch {
    return { tier: "free", source: "default" };
  }
}

export async function writeLicense(info: Omit<LicenseInfo, "source">): Promise<void> {
  await mkdir(dirname(licenseFile()), { recursive: true });
  const payload = {
    tier: normalizeTier(info.tier),
    email: info.email,
    key: info.key,
    issuedAt: info.issuedAt ?? new Date().toISOString()
  };
  await writeFile(licenseFile(), JSON.stringify(payload, null, 2) + "\n", "utf8");
}

export async function clearLicense(): Promise<void> {
  try {
    await writeFile(licenseFile(), JSON.stringify({ tier: "free" }, null, 2) + "\n", "utf8");
  } catch {
    /* ignore */
  }
}

export function meetsTier(current: LicenseTier, required: LicenseTier): boolean {
  return TIER_ORDER[current] >= TIER_ORDER[required];
}

export function tierLabel(t: LicenseTier): string {
  if (t === "ai") return "AI";
  if (t === "pro") return "Pro";
  return "Free";
}

function normalizeTier(raw: unknown): LicenseTier {
  if (raw === "ai" || raw === "pro" || raw === "free") return raw;
  return "free";
}
