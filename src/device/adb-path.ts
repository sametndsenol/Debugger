import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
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

/**
 * Standard Android SDK platform-tools locations. Android Studio installs adb
 * here, and it's often NOT on PATH — but it IS the binary running the adb
 * server that owns the emulator, so we must be able to find it.
 */
function sdkAdbCandidates(exe: string): string[] {
  const home = homedir();
  const dirs: string[] = [];
  for (const env of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]) {
    if (env) dirs.push(join(env, "platform-tools"));
  }
  dirs.push(
    join(home, "AppData", "Local", "Android", "Sdk", "platform-tools"), // Windows
    join(home, "Library", "Android", "sdk", "platform-tools"), // macOS
    join(home, "Android", "Sdk", "platform-tools") // Linux
  );
  return dirs.map((d) => join(d, exe));
}

let cached: string | null | undefined;

/**
 * Resolve the adb executable.
 *
 * IMPORTANT ordering: we prefer an adb the machine ALREADY has (PATH, then the
 * standard Android SDK location) over our bundled copy. The adb server is a
 * singleton on port 5037; when two different adb *versions* run, each kills and
 * restarts the other's server. If Android Studio started the server (its adb)
 * and we then run our bundled adb of a different version, we kill that server —
 * the emulator momentarily drops and our `adb devices` comes back empty ("it
 * didn't connect to the emulator"). Using the machine's own adb keeps the
 * client/server versions matched, so there's no war.
 *
 * The bundled adb is the FALLBACK for machines with no adb of their own (still
 * recent enough for openscreen mDNS / wireless QR pairing). Returns the
 * path/command to use, or null when adb is nowhere available (Android features
 * stay disabled; the iOS proxy path is unaffected).
 */
export async function resolveAdbBinary(): Promise<string | null> {
  if (cached !== undefined) return cached;
  const exe = process.platform === "win32" ? "adb.exe" : "adb";

  // 1. adb on PATH (what Android Studio put there / the user's environment).
  if (await commandExists("adb")) {
    cached = "adb";
    return cached;
  }
  // 2. Standard SDK install location, even when not on PATH.
  for (const candidate of sdkAdbCandidates(exe)) {
    if (existsSync(candidate)) {
      cached = candidate;
      return cached;
    }
  }
  // 3. Bundled adb (zero-install fallback).
  for (const candidate of bundledAdbCandidates(exe)) {
    if (existsSync(candidate)) {
      cached = candidate;
      return cached;
    }
  }
  cached = null;
  return cached;
}
