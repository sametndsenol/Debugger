// Downloads Google's Android platform-tools for the CURRENT platform and stages
// just the adb binary (+ its Windows DLLs) in resources-bin/platform-tools/, so
// electron-builder can bundle it. This makes the Android features — Firebase
// logcat capture + wireless QR pairing — work on a brand-new machine with ZERO
// user install, mirroring how fetch-mitmproxy.cjs bundles the proxy.
//
// "latest" pins to a recent adb (v35+) which is what wireless-debugging mDNS
// (openscreen backend) needs; many machines have an older system adb that can't.
//
// Runnable directly (`node scripts/fetch-adb.cjs`) AND used via the
// electron-builder `beforeBuild` orchestrator (scripts/before-build.cjs).

const { existsSync, mkdirSync, writeFileSync, rmSync, copyFileSync, chmodSync, readdirSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { execFileSync } = require("node:child_process");
const os = require("node:os");

const ZIP_BY_PLATFORM = {
  win32: "platform-tools-latest-windows.zip",
  darwin: "platform-tools-latest-darwin.zip",
  linux: "platform-tools-latest-linux.zip"
};

// Files adb needs at runtime. On Windows adb.exe loads these two DLLs from its
// own directory — without them it won't even start. mac/linux: just the binary.
function neededFiles() {
  return process.platform === "win32"
    ? ["adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll"]
    : ["adb"];
}

async function run() {
  const zip = ZIP_BY_PLATFORM[process.platform];
  if (!zip) {
    console.warn(`[fetch-adb] desteklenmeyen platform: ${process.platform} — atlanıyor (PATH'teki adb kullanılacak)`);
    return;
  }

  const exe = process.platform === "win32" ? "adb.exe" : "adb";
  const outDir = resolve(__dirname, "..", "resources-bin", "platform-tools");
  const primary = join(outDir, exe);
  if (existsSync(primary)) {
    console.log(`[fetch-adb] zaten var: ${primary}`);
    return;
  }

  const url = `https://dl.google.com/android/repository/${zip}`;
  console.log(`[fetch-adb] indiriliyor: ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`indirme başarısız (${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const tmpDir = join(os.tmpdir(), `adb-fetch-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });
  const archive = join(tmpDir, zip);
  writeFileSync(archive, buf);

  // The zip contains a top-level `platform-tools/` folder.
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath "${archive}" -DestinationPath "${tmpDir}" -Force`],
      { stdio: "inherit" }
    );
  } else {
    // macOS/Linux: unzip is the portable choice for .zip (GNU tar can't).
    execFileSync("unzip", ["-o", "-q", archive, "-d", tmpDir], { stdio: "inherit" });
  }

  mkdirSync(outDir, { recursive: true });
  for (const name of neededFiles()) {
    const found = findFile(tmpDir, name);
    if (!found) throw new Error(`arşivde ${name} bulunamadı`);
    const dest = join(outDir, name);
    copyFileSync(found, dest);
    if (name === exe) chmodSync(dest, 0o755);
  }
  rmSync(tmpDir, { recursive: true, force: true });

  console.log(`[fetch-adb] hazır: ${primary}`);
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

// electron-builder beforeBuild orchestrator entry point.
module.exports = async function () {
  await run();
  return true;
};

if (require.main === module) {
  run().catch((err) => {
    console.error("[fetch-adb] HATA:", err.message);
    process.exit(1);
  });
}
