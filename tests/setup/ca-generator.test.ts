import { describe, it, expect } from "vitest";
import forge from "node-forge";
import { generateBrandedCa } from "../../src/setup/ca-generator.js";

describe("generateBrandedCa", () => {
  it("produces a self-signed CA with the right Subject", () => {
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    const cn = cert.subject.getField("CN")?.value;
    const o = cert.subject.getField("O")?.value;
    expect(cn).toBe("Analytics Test CA");
    expect(o).toBe("Analytics Test");
    // Self-signed: issuer = subject.
    expect(cert.issuer.getField("CN")?.value).toBe(cn);
  });

  it("uses RSA 2048", () => {
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    const pubKey = cert.publicKey as forge.pki.rsa.PublicKey;
    expect(pubKey.n.bitLength()).toBeGreaterThanOrEqual(2048);
    expect(pubKey.n.bitLength()).toBeLessThanOrEqual(2049);
  });

  it("sets basicConstraints critical CA:TRUE", () => {
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    const bc = cert.getExtension("basicConstraints") as { critical: boolean; cA: boolean } | null;
    expect(bc).toBeTruthy();
    expect(bc!.critical).toBe(true);
    expect(bc!.cA).toBe(true);
  });

  it("sets keyUsage critical with cert/CRL signing rights", () => {
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    const ku = cert.getExtension("keyUsage") as {
      critical: boolean;
      keyCertSign: boolean;
      cRLSign: boolean;
      digitalSignature: boolean;
    } | null;
    expect(ku).toBeTruthy();
    expect(ku!.critical).toBe(true);
    expect(ku!.keyCertSign).toBe(true);
    expect(ku!.cRLSign).toBe(true);
    expect(ku!.digitalSignature).toBe(true);
  });

  it("does NOT carry extKeyUsage on the CA cert", () => {
    // This is the core bug we're working around: mitmproxy's default CA
    // includes EKU=serverAuth, which strict app-side cert validators reject.
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    const eku = cert.getExtension("extKeyUsage");
    // forge returns null (not undefined) when the extension is absent.
    expect(eku == null).toBe(true);
  });

  it("includes subjectKeyIdentifier and authorityKeyIdentifier", () => {
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    expect(cert.getExtension("subjectKeyIdentifier")).toBeTruthy();
    expect(cert.getExtension("authorityKeyIdentifier")).toBeTruthy();
  });

  it("produces a 10-year validity window by default", () => {
    const ca = generateBrandedCa();
    const cert = forge.pki.certificateFromPem(ca.certPem);
    const years =
      (cert.validity.notAfter.getTime() - cert.validity.notBefore.getTime()) /
      (365.25 * 24 * 60 * 60 * 1000);
    expect(years).toBeGreaterThanOrEqual(9.9);
    expect(years).toBeLessThanOrEqual(10.1);
  });

  it("combinedPem contains both private key and cert", () => {
    const ca = generateBrandedCa();
    expect(ca.combinedPem).toContain("BEGIN RSA PRIVATE KEY");
    expect(ca.combinedPem).toContain("BEGIN CERTIFICATE");
    // mitmproxy expects key first.
    expect(ca.combinedPem.indexOf("BEGIN RSA PRIVATE KEY")).toBeLessThan(
      ca.combinedPem.indexOf("BEGIN CERTIFICATE")
    );
  });

  it("certDer is a valid DER buffer (decodable by forge)", () => {
    const ca = generateBrandedCa();
    expect(ca.certDer.length).toBeGreaterThan(100);
    const asn1 = forge.asn1.fromDer(ca.certDer.toString("binary"));
    const cert = forge.pki.certificateFromAsn1(asn1);
    expect(cert.subject.getField("CN")?.value).toBe("Analytics Test CA");
  });

  it("each call produces a fresh keypair (no global state)", () => {
    const a = generateBrandedCa();
    const b = generateBrandedCa();
    expect(a.combinedPem).not.toEqual(b.combinedPem);
  });

  it("respects custom branding", () => {
    const ca = generateBrandedCa({
      commonName: "Acme Debug CA",
      organization: "Acme",
      country: "TR",
      validityYears: 5
    });
    const cert = forge.pki.certificateFromPem(ca.certPem);
    expect(cert.subject.getField("CN")?.value).toBe("Acme Debug CA");
    expect(cert.subject.getField("O")?.value).toBe("Acme");
    expect(cert.subject.getField("C")?.value).toBe("TR");
    const years =
      (cert.validity.notAfter.getTime() - cert.validity.notBefore.getTime()) /
      (365.25 * 24 * 60 * 60 * 1000);
    expect(years).toBeGreaterThanOrEqual(4.9);
    expect(years).toBeLessThanOrEqual(5.1);
  });
});
