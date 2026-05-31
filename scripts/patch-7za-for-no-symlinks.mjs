// One-shot patch: replaces the bundled 7za.exe with a tiny C# wrapper
// that excludes `darwin/` from extraction and promotes 7za exit code 2
// (symlink-only failures) to 0. Without this, electron-builder fails on
// Windows installs without Developer Mode / Administrator because the
// `winCodeSign` archive contains macOS .dylib symlinks that need the
// SeCreateSymbolicLinkPrivilege to extract.
//
// Idempotent: skips if 7za-real.exe already exists.

import { execFileSync } from "node:child_process";
import { existsSync, copyFileSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  console.log("[patch-7za] non-Windows host — nothing to do.");
  process.exit(0);
}

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const sevenZipDir = resolve(root, "node_modules", "7zip-bin", "win", "x64");
const seven = resolve(sevenZipDir, "7za.exe");
const real = resolve(sevenZipDir, "7za-real.exe");
const src = resolve(here, "7za-wrapper.cs");

if (!existsSync(seven)) {
  console.log("[patch-7za] 7za.exe not found — skipping (run `npm install` first).");
  process.exit(0);
}

if (existsSync(real)) {
  console.log("[patch-7za] wrapper already installed.");
  process.exit(0);
}

const csc = resolve(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
if (!existsSync(csc)) {
  console.warn(`[patch-7za] csc.exe not found at ${csc} — cannot install wrapper.`);
  console.warn("[patch-7za] You may hit symlink errors during `npm run dist`. Enable");
  console.warn("[patch-7za] Windows Developer Mode (Settings → For developers) or run");
  console.warn("[patch-7za] from an elevated terminal to work around it.");
  process.exit(0);
}

copyFileSync(seven, real);
execFileSync(csc, ["/nologo", "/target:exe", `/out:${seven}`, src], { stdio: "inherit" });
const after = statSync(seven);
console.log(`[patch-7za] wrapper compiled (${after.size} bytes).`);
