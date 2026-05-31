import forge from "node-forge";

/**
 * Generates a branded EKU-less CA certificate compatible with mitmproxy.
 *
 * Why we don't let mitmproxy generate its own CA:
 *
 * mitmproxy's default CA cert includes an `Extended Key Usage` extension
 * (TLS Web Server Authentication). This is technically valid per RFC 5280
 * but isn't what real-world public CAs do — public root CAs omit EKU and
 * leave it for the leaf cert. Strict cert validators in production apps
 * (Defacto, Trendyol, many Akamai/Cloudflare-fronted SDKs) reject the
 * mitmproxy chain because of this EKU presence. HTTP Toolkit's CA omits
 * EKU and is consequently accepted by far more apps.
 *
 * Recipe mirrored from HTTP Toolkit:
 *  - RSA 2048
 *  - 10-year validity
 *  - basicConstraints critical, CA:TRUE
 *  - keyUsage critical: digitalSignature + keyCertSign + cRLSign
 *  - subjectKeyIdentifier (non-critical)
 *  - authorityKeyIdentifier (non-critical, self-signed)
 *  - NO extendedKeyUsage on the CA itself
 *  - Random branded Subject so app-side blocklists keyed on
 *    "CN=mitmproxy" don't match.
 */

export type GeneratedCaPem = {
  /** PEM-encoded private key + cert concatenation (mitmproxy's `mitmproxy-ca.pem` format) */
  combinedPem: string;
  /** PEM-encoded cert only (`mitmproxy-ca-cert.pem`) */
  certPem: string;
  /** DER-encoded cert (`mitmproxy-ca-cert.cer`) — what iOS / Android install */
  certDer: Buffer;
  /** PEM-encoded private key only */
  keyPem: string;
};

export type GenerateCaOptions = {
  /** Subject CN (defaults to "Analytics Test CA") */
  commonName?: string;
  /** Subject O  (defaults to "Analytics Test") */
  organization?: string;
  /** Subject C  (defaults to "XX" — matches HTTP Toolkit) */
  country?: string;
  /** Validity in years (defaults to 10) */
  validityYears?: number;
};

export function generateBrandedCa(opts: GenerateCaOptions = {}): GeneratedCaPem {
  const commonName = opts.commonName ?? "Analytics Test CA";
  const organization = opts.organization ?? "Analytics Test";
  const country = opts.country ?? "XX";
  const years = opts.validityYears ?? 10;

  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = generateSerial();

  // Back-date by 24h to absorb client clock skew (same trick mitmproxy +
  // HTTPToolkit + every other CA tool uses).
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime());
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + years);

  const attrs: forge.pki.CertificateField[] = [
    { name: "countryName", value: country },
    { name: "organizationName", value: organization },
    { name: "commonName", value: commonName }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs); // self-signed

  cert.setExtensions([
    {
      name: "basicConstraints",
      critical: true,
      cA: true
    },
    {
      name: "keyUsage",
      critical: true,
      keyCertSign: true,
      cRLSign: true,
      digitalSignature: true
    },
    {
      name: "subjectKeyIdentifier"
      // node-forge computes this from the public key automatically
    },
    {
      name: "authorityKeyIdentifier",
      keyIdentifier: true,
      authorityCertIssuer: false,
      serialNumber: false
    }
    // Intentionally NO extendedKeyUsage on the CA. That's the entire point.
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  // mitmproxy expects key first then cert in the combined .pem.
  const combinedPem = keyPem.replace(/\r?\n?$/, "\n") + certPem.replace(/\r?\n?$/, "\n");
  const certDerBytes = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const certDer = Buffer.from(certDerBytes, "binary");

  return { combinedPem, certPem, certDer, keyPem };
}

function generateSerial(): string {
  // 20 random bytes -> hex. Forge accepts hex serials. Strip leading zeros
  // so the int value stays positive (high bit unset).
  const bytes = forge.random.getBytesSync(20);
  let hex = forge.util.bytesToHex(bytes);
  if (hex.length > 0 && parseInt(hex.charAt(0), 16) >= 8) {
    // Flip the high bit so the encoded int is unambiguously positive.
    hex = (parseInt(hex.charAt(0), 16) & 0x7).toString(16) + hex.slice(1);
  }
  return hex;
}
