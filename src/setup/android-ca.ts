import forge from "node-forge";

/**
 * Compute the Android system CA store filename for a certificate.
 *
 * Android's system trust store (/system/etc/security/cacerts) names each cert
 * `<subject_hash_old>.0`, where `subject_hash_old` is OpenSSL's *legacy* name
 * hash: MD5 over the DER encoding of the certificate's Subject, with the first
 * 4 bytes read as a little-endian unsigned int and printed as 8 hex digits.
 * (This is what `openssl x509 -subject_hash_old` prints.)
 *
 * We need this so that, on a rooted device, we can drop our CA into the system
 * store under the exact filename Android looks it up by — mirroring what
 * HTTP Toolkit does. A user-store cert (Settings → install cert) is ignored by
 * apps targeting Android 7+ (API 24+), which is why Adjust/Firebase traffic
 * "comes through in HTTP Toolkit but not here": those apps only trust system
 * CAs.
 */
export function androidSystemCertHash(certPem: string): string {
  const cert = forge.pki.certificateFromPem(certPem);
  const subjectAsn1 = forge.pki.distinguishedNameToAsn1(cert.subject);
  const der = forge.asn1.toDer(subjectAsn1).getBytes();
  const md5 = forge.md.md5.create();
  md5.update(der);
  const digest = md5.digest().getBytes();
  const b0 = digest.charCodeAt(0) & 0xff;
  const b1 = digest.charCodeAt(1) & 0xff;
  const b2 = digest.charCodeAt(2) & 0xff;
  const b3 = digest.charCodeAt(3) & 0xff;
  const value = ((b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0);
  return value.toString(16).padStart(8, "0");
}

/**
 * Shell script (run as root on the device) that installs a pushed cert into
 * the system trust store using a tmpfs overlay — so it works even when
 * /system is read-only and WITHOUT permanently modifying the real partition
 * (the overlay is gone on reboot). This is the widely-used approach for
 * Android 10–13. `$1` is the subject-hash filename stem.
 *
 * On Android 14+ the runtime cert store moved to an APEX mount that per-process
 * namespaces read; a plain tmpfs mount here may not reach already-running apps,
 * so a Magisk cert module is more reliable there. We still attempt it and
 * report what happened.
 */
export function systemCertInstallScript(): string {
  return [
    "#!/system/bin/sh",
    'HASH="$1"',
    "CERTS=/system/etc/security/cacerts",
    "SRC=/data/local/tmp/$HASH.0",
    "TMP=/data/local/tmp/ac-cacerts",
    'if [ ! -f "$SRC" ]; then echo "AC_NO_SRC"; exit 1; fi',
    'mkdir -p "$TMP"',
    'cp "$CERTS"/* "$TMP"/ 2>/dev/null',
    'mount -t tmpfs tmpfs "$CERTS" 2>/dev/null',
    'cp "$TMP"/* "$CERTS"/ 2>/dev/null',
    'cp "$SRC" "$CERTS/$HASH.0"',
    'chown root:root "$CERTS"/* 2>/dev/null',
    'chmod 644 "$CERTS"/* 2>/dev/null',
    'chcon u:object_r:system_file:s0 "$CERTS"/* 2>/dev/null',
    'if [ -f "$CERTS/$HASH.0" ]; then echo "AC_OK"; else echo "AC_FAIL"; fi'
  ].join("\n");
}
