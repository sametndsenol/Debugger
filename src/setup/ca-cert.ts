import { homedir } from "node:os";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { generateBrandedCa } from "./ca-generator.js";

const DEFAULT_DIR = resolve(homedir(), ".mitmproxy");
const CER_FILENAME = "mitmproxy-ca-cert.cer";
const PEM_FILENAME = "mitmproxy-ca-cert.pem";
const COMBINED_FILENAME = "mitmproxy-ca.pem";

export type CaCertInfo = {
  present: boolean;
  cerPath: string;
  pemPath: string;
  sizeBytes?: number;
  sha1?: string;
  sha256?: string;
};

export async function inspectCaCert(): Promise<CaCertInfo> {
  const cerPath = resolve(DEFAULT_DIR, CER_FILENAME);
  const pemPath = resolve(DEFAULT_DIR, PEM_FILENAME);
  try {
    const st = await stat(cerPath);
    const buf = await readFile(cerPath);
    return {
      present: true,
      cerPath,
      pemPath,
      sizeBytes: st.size,
      sha1: createHash("sha1").update(buf).digest("hex").toUpperCase().match(/.{2}/g)!.join(":"),
      sha256: createHash("sha256").update(buf).digest("hex").toUpperCase().match(/.{2}/g)!.join(":")
    };
  } catch {
    return { present: false, cerPath, pemPath };
  }
}

/**
 * Returns true when the cert at the given PEM path was produced by mitmproxy's
 * own generator (which incorrectly adds `extendedKeyUsage=serverAuth` to the
 * CA cert and trips production app validators). Detected by:
 *   - Subject containing "mitmproxy", or
 *   - Presence of an extKeyUsage OID in the DER bytes.
 *
 * We treat such certs as "needs to be replaced" even if a file is already on
 * disk, so a user who installed mitmproxy before us still gets the clean cert.
 */
async function isLegacyMitmproxyCert(pemPath: string): Promise<boolean> {
  try {
    const pem = await readFile(pemPath, "utf8");
    if (/CN\s*=\s*mitmproxy/i.test(pem) || /O\s*=\s*mitmproxy/i.test(pem)) return true;
    // The extKeyUsage OID is 2.5.29.37. mitmproxy embeds it in the CA cert,
    // HTTPToolkit / our generator do not. Look for the encoded sequence
    // `06 03 55 1D 25` (id-pe-extKeyUsage as DER OID) within the cert bytes.
    // (false positive risk is acceptable — re-generating is cheap.)
    const certBase64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    const der = Buffer.from(certBase64, "base64");
    const marker = Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x25]);
    return der.indexOf(marker) !== -1;
  } catch {
    return false;
  }
}

/**
 * Ensure a clean, branded, EKU-less CA exists at the mitmproxy confdir.
 *
 * Generation path: pure Node (node-forge). We do NOT shell out to mitmdump
 * or openssl — the packaged Electron app needs to work on machines that
 * don't have either tool on PATH yet.
 *
 * Idempotent. If a clean cert already exists, returns it untouched. If a
 * legacy mitmproxy-generated cert exists (with the EKU bug), it's replaced
 * and the old files are backed up alongside.
 */
export async function ensureCaCert(): Promise<CaCertInfo> {
  await mkdir(DEFAULT_DIR, { recursive: true });
  const cerPath = resolve(DEFAULT_DIR, CER_FILENAME);
  const pemPath = resolve(DEFAULT_DIR, PEM_FILENAME);
  const combinedPath = resolve(DEFAULT_DIR, COMBINED_FILENAME);

  const initial = await inspectCaCert();
  if (initial.present && !(await isLegacyMitmproxyCert(pemPath))) {
    return initial;
  }

  // If a legacy mitmproxy cert is present, back it up so the user's other
  // mitmproxy workflows can be restored. We only back up once — subsequent
  // runs see the .bak file and skip.
  if (initial.present) {
    await backupIfNotExists(cerPath, cerPath + ".legacy.bak");
    await backupIfNotExists(pemPath, pemPath + ".legacy.bak");
    await backupIfNotExists(combinedPath, combinedPath + ".legacy.bak");
  }

  const ca = generateBrandedCa();
  await writeFile(combinedPath, ca.combinedPem, "utf8");
  await writeFile(pemPath, ca.certPem, "utf8");
  await writeFile(cerPath, ca.certDer);

  return inspectCaCert();
}

async function backupIfNotExists(src: string, dst: string): Promise<void> {
  try {
    await stat(dst);
    return; // backup already exists
  } catch {
    /* fall through */
  }
  try {
    const buf = await readFile(src);
    await mkdir(dirname(dst), { recursive: true });
    await writeFile(dst, buf);
  } catch {
    /* source missing — nothing to back up */
  }
}
