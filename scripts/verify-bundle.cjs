// electron-builder `afterPack` hook: hard-fails the build if the bundled
// mitmdump binary did not make it into the packed app. Without this guard a
// silent beforeBuild fetch failure (or a stale/empty resources-bin) ships a
// portable/installer that crashes at runtime with "mitmdump bulunamadı" — the
// exact bug this guards against. Better to break the build than the user.
//
// Runs once per target's packed output (context.appOutDir):
//   win  -> <appOutDir>/resources/mitmproxy/mitmdump.exe
//   linux-> <appOutDir>/resources/mitmproxy/mitmdump
//   mac  -> <appOutDir>/<Product>.app/Contents/Resources/mitmproxy/mitmproxy.app/Contents/MacOS/mitmdump

const { existsSync, statSync, readdirSync } = require("node:fs");
const { join } = require("node:path");

// A real mitmdump standalone binary is tens of MB. Anything tiny means a
// broken/placeholder file slipped through.
const MIN_BYTES = 1_000_000;

module.exports = async function (context) {
  const platform = context.electronPlatformName; // "win32" | "darwin" | "linux"
  const appOutDir = context.appOutDir;

  let binPath;
  if (platform === "darwin") {
    const productName = context.packager.appInfo.productFilename;
    binPath = join(
      appOutDir,
      `${productName}.app`,
      "Contents",
      "Resources",
      "mitmproxy",
      "mitmproxy.app",
      "Contents",
      "MacOS",
      "mitmdump"
    );
  } else {
    const exe = platform === "win32" ? "mitmdump.exe" : "mitmdump";
    binPath = join(appOutDir, "resources", "mitmproxy", exe);
  }

  if (!existsSync(binPath)) {
    let hint = "";
    const dir = join(binPath, "..");
    try {
      hint = ` (mitmproxy dizini içeriği: ${readdirSync(dir).join(", ") || "boş"})`;
    } catch {
      hint = " (mitmproxy dizini hiç yok)";
    }
    throw new Error(
      `[verify-bundle] mitmdump paket içinde yok: ${binPath}${hint}. ` +
        `beforeBuild fetch başarısız olmuş olabilir — \`node scripts/fetch-mitmproxy.cjs\` ile indirip tekrar deneyin.`
    );
  }

  const size = statSync(binPath).size;
  if (size < MIN_BYTES) {
    throw new Error(
      `[verify-bundle] mitmdump şüpheli derecede küçük (${size} bayt): ${binPath}. ` +
        `Bozuk/yarım indirme olabilir — resources-bin/mitmproxy silip yeniden indirin.`
    );
  }

  console.log(`[verify-bundle] OK: mitmdump paketlendi (${size} bayt) -> ${binPath}`);
  return true;
};
