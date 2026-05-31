// Downloads the standalone mitmdump for the CURRENT platform/arch and places it
// in resources-bin/mitmproxy/, so electron-builder can bundle it. The standalone
// build embeds Python — the end user installs NOTHING.
//
// Runnable directly (`node scripts/fetch-mitmproxy.cjs`) AND used as an
// electron-builder `beforeBuild` hook (default export), so the binary is
// always present before packaging regardless of how the build is invoked.
//
// Platform note: Windows/Linux ship a single self-contained mitmdump binary, so
// we just copy that one file. macOS ships a full `mitmproxy.app` (PyInstaller):
// the launcher at Contents/MacOS/mitmdump depends on its sibling
// Contents/Frameworks AND on internal symlinks (Python.framework/Versions/
// Current, Contents/Resources/* → ../Frameworks/*). So on macOS we extract the
// WHOLE .app directly (tar preserves symlinks) — copying out the lone launcher,
// or copying the bundle with fs.cp, breaks it and mitmdump won't start.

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
  // On macOS the runnable launcher lives inside the bundled .app.
  const outBin =
    process.platform === "darwin"
      ? join(outDir, "mitmproxy.app", "Contents", "MacOS", "mitmdump")
      : join(outDir, exe);

  if (existsSync(outBin)) {
    console.log(`[fetch-mitmproxy] zaten var: ${outBin}`);
    return;
  }

  const url = `https://downloads.mitmproxy.org/${MITM_VERSION}/mitmproxy-${MITM_VERSION}-${suffix}`;
  console.log(`[fetch-mitmproxy] indiriliyor: ${url}`);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`indirme başarısız (${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const tmpDir = join(os.tmpdir(), `mitm-fetch-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });
  const archive = join(tmpDir, suffix);
  writeFileSync(archive, buf);

  if (process.platform === "darwin") {
    // Extract the entire .app directly into outDir, preserving symlinks (-p).
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    execFileSync("tar", ["-xzpf", archive, "-C", outDir], { stdio: "inherit" });
    rmSync(tmpDir, { recursive: true, force: true });

    if (!existsSync(outBin)) {
      const found = findFile(outDir, exe);
      throw new Error(`mitmdump beklenen konumda yok: ${outBin}` + (found ? ` (asıl: ${found})` : ""));
    }
    chmodSync(outBin, 0o755);

    // De-quarantine + ad-hoc sign the WHOLE bundle (no Apple cert needed) so it
    // launches inside our unsigned app. Best-effort: unsigned already runs once
    // the bundle/symlinks are intact, so failures here are non-fatal.
    const app = join(outDir, "mitmproxy.app");
    try {
      execFileSync("xattr", ["-cr", app], { stdio: "inherit" });
    } catch (e) {
      console.warn("[fetch-mitmproxy] xattr temizlenemedi:", e.message);
    }
    try {
      execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
      console.log("[fetch-mitmproxy] ad-hoc imzalandı (codesign -)");
    } catch (e) {
      console.warn("[fetch-mitmproxy] codesign atlandı:", e.message);
    }
  } else {
    // Windows/Linux: single self-contained binary — copy just that file.
    mkdirSync(outDir, { recursive: true });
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
    chmodSync(outBin, 0o755);
    rmSync(tmpDir, { recursive: true, force: true });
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
