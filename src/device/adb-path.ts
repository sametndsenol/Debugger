import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { existsSync } from "node:fs";
import { commandExists } from "../utils/exec.js";

/**
 * Locations the bundled adb may live at. We ship a known-recent adb (fetched by
 * scripts/fetch-adb.cjs at build time) so Android features — Firebase logcat
 * capture + wireless QR pairing — work on a brand-new machine with ZERO user
 * install, the same way mitmdump is bundled for the proxy path. A recent adb
 * also satisfies the openscreen mDNS requirement that old system adb misses.
 */
function bundledAdbCandidates(exe: string): string[] {
  const out: string[] = [];
  // Packaged Electron: <app>/Contents/Resources/platform-tools (mac) or
  // resources/platform-tools (win/linux).
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) out.push(join(resourcesPath, "platform-tools", exe));
  // Dev / unpackaged: resources-bin/platform-tools at the repo root (this file
  // runs from dist/device or src/device, so two levels up is the repo root).
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    out.push(resolve(here, "..", "..", "resources-bin", "platform-tools", exe));
  } catch {
    /* import.meta unavailable */
  }
  return out;
}

let cached: string | null | undefined;

/**
 * Resolve the adb executable. Prefers the bundled binary (zero user install),
 * then falls back to PATH. Returns the path/command to use, or null when adb
 * is nowhere available (Android features stay disabled, iOS proxy unaffected).
 */
export async function resolveAdbBinary(): Promise<string | null> {
  if (cached !== undefined) return cached;
  const exe = process.platform === "win32" ? "adb.exe" : "adb";
  for (const candidate of bundledAdbCandidates(exe)) {
    if (existsSync(candidate)) {
      cached = candidate;
      return cached;
    }
  }
  cached = (await commandExists("adb")) ? "adb" : null;
  return cached;
}
