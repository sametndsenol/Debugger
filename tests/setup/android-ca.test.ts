import { describe, it, expect } from "vitest";
import { androidSystemCertHash, systemCertInstallScript } from "../../src/setup/android-ca.js";
import { generateBrandedCa } from "../../src/setup/ca-generator.js";

describe("androidSystemCertHash", () => {
  it("matches OpenSSL subject_hash_old for the default branded subject", () => {
    // The Android system store names certs <subject_hash_old>.0. The hash
    // depends ONLY on the Subject DN (fixed for our branded CA), so it's
    // deterministic regardless of the random key. Cross-checked against
    // `openssl x509 -subject_hash_old`.
    const ca = generateBrandedCa();
    expect(androidSystemCertHash(ca.certPem)).toBe("070c8665");
  });

  it("changes when the subject changes", () => {
    const a = generateBrandedCa({ commonName: "Other CA", organization: "Other" });
    expect(androidSystemCertHash(a.certPem)).not.toBe("070c8665");
    // 8 lowercase hex digits.
    expect(androidSystemCertHash(a.certPem)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("install script echoes a success sentinel and targets the system store", () => {
    const script = systemCertInstallScript();
    expect(script).toContain("/system/etc/security/cacerts");
    expect(script).toContain("AC_OK");
    expect(script).toContain("mount -t tmpfs");
  });
});
