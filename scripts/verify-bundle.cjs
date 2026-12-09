// electron-builder `afterPack` hook: hard-fails the build if a bundled binary
// did not make it into the packed app. Without this guard a silent beforeBuild
// fetch failure (or a stale/empty resources-bin) ships a portable/installer
// that crashes at runtime ("mitmdump bulunamadı") or silently disables Android
// (missing adb). Better to break the build than the user.
//
// Runs once per target's packed output (context.appOutDir):
//   win  -> <appOutDir>/resources/{mitmproxy/mitmdump.exe, platform-tools/adb.exe}
//   linux-> <appOutDir>/resources/{mitmproxy/mitmdump, platform-tools/adb}
//   mac  -> <appOutDir>/<Product>.app/Contents/Resources/...

const { existsSync, statSync, readdirSync } = require("node:fs");
const { join } = require("node:path");

function resourcesDir(context) {
  const platform = context.electronPlatformName; // "win32" | "darwin" | "linux"
  if (platform === "darwin") {
    const productName = context.packager.appInfo.productFilename;
    return join(context.appOutDir, `${productName}.app`, "Contents", "Resources");
  }
  return join(context.appOutDir, "resources");
}

function verify(label, binPath, minBytes, fetchScript) {
  if (!existsSync(binPath)) {
    let hint = "";
    try {
      hint = ` (dizin içeriği: ${readdirSync(join(binPath, "..")).join(", ") || "boş"})`;
    } catch {
      hint = " (dizin hiç yok)";
    }
    throw new Error(
      `[verify-bundle] ${label} paket içinde yok: ${binPath}${hint}. ` +
        `beforeBuild fetch başarısız olmuş olabilir — \`node scripts/${fetchScript}\` ile indirip tekrar deneyin.`
    );
  }
  const size = statSync(binPath).size;
  if (size < minBytes) {
    throw new Error(
      `[verify-bundle] ${label} şüpheli derecede küçük (${size} bayt): ${binPath}. ` +
        `Bozuk/yarım indirme olabilir — resources-bin silip yeniden indirin.`
    );
  }
  console.log(`[verify-bundle] OK: ${label} paketlendi (${size} bayt) -> ${binPath}`);
}

function findMatching(dir, test) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (test(entry.name)) out.push(p);
    if (entry.isDirectory()) out.push(...findMatching(p, test));
  }
  return out;
}

module.exports = async function (context) {
  const platform = context.electronPlatformName;
  const res = resourcesDir(context);

  if (platform === "win32") {
    // Windows ships embedded Python + mitmproxy wheels (see fetch-mitmproxy.cjs),
    // NOT the standalone mitmdump.exe — and must carry no WinDivert driver.
    const m = join(res, "mitmproxy");
    verify("mitmdump-python", join(m, "python", "mitmdump-python.exe"), 50_000, "fetch-mitmproxy.cjs");
    verify("mitmdump-launcher", join(m, "mitmdump-launcher.py"), 50, "fetch-mitmproxy.cjs");
    verify(
      "mitmproxy paketi",
      join(m, "python", "Lib", "site-packages", "mitmproxy", "tools", "main.py"),
      1_000,
      "fetch-mitmproxy.cjs"
    );
    // Only one executable may ship: the signed, renamed python.exe.
    const forbidden = findMatching(
      m,
      (n) => /\.sys$|^windivert.*\.(dll|lib)$/i.test(n) || (/\.exe$/i.test(n) && n !== "mitmdump-python.exe")
    );
    if (forbidden.length) {
      throw new Error(`[verify-bundle] antivirüs riskli dosyalar pakette: ${forbidden.join(", ")}`);
    }
    console.log("[verify-bundle] OK: WinDivert sürücüsü yok, tek exe mitmdump-python.exe");
  } else {
    // mitmdump: a real standalone binary is tens of MB; tiny = broken.
    const mitmPath =
      platform === "darwin"
        ? join(res, "mitmproxy", "mitmproxy.app", "Contents", "MacOS", "mitmdump")
        : join(res, "mitmproxy", "mitmdump");
    verify("mitmdump", mitmPath, 1_000_000, "fetch-mitmproxy.cjs");
  }

  // adb: the real binary is ~1-5 MB; 500 KB threshold catches placeholders.
  const adbExe = platform === "win32" ? "adb.exe" : "adb";
  verify("adb", join(res, "platform-tools", adbExe), 500_000, "fetch-adb.cjs");

  return true;
};
