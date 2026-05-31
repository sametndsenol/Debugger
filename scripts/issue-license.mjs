#!/usr/bin/env node
// Issue a signed license key. Requires the PRIVATE signing key (never commit it).
//
// Usage:
//   node scripts/issue-license.mjs --tier ai --email user@x.com --days 365
//   node scripts/issue-license.mjs --tier pro                      (perpetual)
//
// Private key resolution (first found):
//   --key <path>  |  $LICENSE_SIGNING_KEY (PEM contents)  |  ~/.analytics-test/license-signing-private.pem
//
// Output: the license key string to paste into the app's License page.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sign as edSign, createPrivateKey } from "node:crypto";

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

const tier = arg("tier");
if (!["free", "pro", "ai"].includes(tier)) {
  console.error("HATA: --tier free|pro|ai zorunlu");
  process.exit(1);
}
const email = arg("email");
const days = arg("days") ? Number(arg("days")) : undefined;

let privateKeyPem;
const keyPath = arg("key");
if (keyPath) {
  privateKeyPem = readFileSync(keyPath, "utf8");
} else if (process.env.LICENSE_SIGNING_KEY) {
  privateKeyPem = process.env.LICENSE_SIGNING_KEY;
} else {
  const def = join(homedir(), ".analytics-test", "license-signing-private.pem");
  try {
    privateKeyPem = readFileSync(def, "utf8");
  } catch {
    console.error(`HATA: private key bulunamadı. --key <path> ver veya ${def} oluştur.`);
    process.exit(1);
  }
}

const now = Math.floor(Date.now() / 1000);
const payload = { tier, iat: now };
if (email) payload.email = email;
if (days && days > 0) payload.exp = now + days * 86400;

const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
const sig = edSign(null, Buffer.from(body, "utf8"), createPrivateKey(privateKeyPem)).toString("base64url");
const token = `${body}.${sig}`;

console.error(`tier=${tier}${email ? ` email=${email}` : ""}${days ? ` expires in ${days}d` : " (perpetual)"}`);
console.log(token);
