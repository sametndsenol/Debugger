// Downloads the standalone mitmdump binary for the CURRENT platform/arch and
// places it in resources-bin/mitmproxy/, so electron-builder can bundle it.
// The standalone build embeds Python — the end user installs NOTHING.
//
// Runnable directly (`node scripts/fetch-mitmproxy.cjs`) AND used as an
// electron-builder `beforeBuild` hook (default export), so the binary is
// always present before packaging regardless of how the build is invoked.

const { existsSync, mkdirSync, writeFileSync, rmSync, copyFileSync, chmodSync, readdirSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { execFileSync } = require("node:child_process");
const os = require("node:os");

const MITM_VERSION = "12.2.3";

const SUFFIX_BY_TARGET = {
  "win32-x64": "windows-x86_64.zip",
  "darwin-arm64": "macos-arm64.tar.gz",
  "darwin-x64": "macos-x86_64.tar.gz",
  "linux-x64": "linux-x86_64.tar.gz"
};

async function run() {
  const target = `${process.platform}-${process.arch}`;
  const suffix = SUFFIX_BY_TARGET[target];
  if (!suffix) {
    console.warn(`[fetch-mitmproxy] desteklenmeyen platform: ${target} — atlanıyor (PATH'teki mitmdump kullanılacak)`);
    return;
  }

  const exe = process.platform === "win32" ? "mitmdump.exe" : "mitmdump";
  const outDir = resolve(__dirname, "..", "resources-bin", "mitmproxy");
  const outBin = join(outDir, exe);

  if (existsSync(outBin)) {
    console.log(`[fetch-mitmproxy] zaten var: ${outBin}`);
    return;
  }

  mkdirSync(outDir, { recursive: true });
  const url = `https://downloads.mitmproxy.org/${MITM_VERSION}/mitmproxy-${MITM_VERSION}-${suffix}`;
  console.log(`[fetch-mitmproxy] indiriliyor: ${url}`);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`indirme başarısız (${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const tmpDir = join(os.tmpdir(), `mitm-fetch-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });
  const archive = join(tmpDir, suffix);
  writeFileSync(archive, buf);

  // Extract. On Windows the asset is a .zip — use PowerShell Expand-Archive
  // (avoids git-bash GNU tar choking on `C:` paths). On macOS/Linux it's a
  // .tar.gz — use tar.
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath "${archive}" -DestinationPath "${tmpDir}" -Force`],
      { stdio: "inherit" }
    );
  } else {
    execFileSync("tar", ["-xzf", archive, "-C", tmpDir], { stdio: "inherit" });
  }

  const found = findFile(tmpDir, exe);
  if (!found) throw new Error(`arşivde ${exe} bulunamadı`);
  copyFileSync(found, outBin);
  if (process.platform !== "win32") chmodSync(outBin, 0o755);
  rmSync(tmpDir, { recursive: true, force: true });

  // macOS: Apple Silicon refuses to run unsigned executables, and Gatekeeper
  // quarantines/"removes" untrusted binaries. Strip any quarantine attribute
  // and apply an ad-hoc signature (no Apple Developer cert needed) so the
  // bundled mitmdump actually launches inside our (unsigned) app.
  if (process.platform === "darwin") {
    try {
      execFileSync("xattr", ["-cr", outBin], { stdio: "inherit" });
    } catch (e) {
      console.warn("[fetch-mitmproxy] xattr temizlenemedi:", e.message);
    }
    try {
      execFileSync("codesign", ["--force", "--deep", "--sign", "-", outBin], { stdio: "inherit" });
      console.log("[fetch-mitmproxy] ad-hoc imzalandı (codesign -)");
    } catch (e) {
      console.warn("[fetch-mitmproxy] codesign başarısız:", e.message);
    }
  }

  console.log(`[fetch-mitmproxy] hazır: ${outBin}`);
}

function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return p;
    }
  }
  return null;
}

// electron-builder beforeBuild hook entry point.
module.exports = async function () {
  await run();
  // returning true lets electron-builder continue its normal dependency step
  return true;
};

if (require.main === module) {
  run().catch((err) => {
    console.error("[fetch-mitmproxy] HATA:", err.message);
    process.exit(1);
  });
}
