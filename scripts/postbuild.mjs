// Copies non-TS runtime assets from src/ into dist/ so the compiled JS
// keeps working in production (Electron asar + npm publish + standalone CLI).
//
// Right now this is only the mitmproxy capture-script.py — but the script is
// shaped so new sibling assets can be added without restructuring tsc.

import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const items = [
  {
    from: resolve(root, "src", "proxy", "capture-script.py"),
    to: resolve(root, "dist", "proxy", "capture-script.py")
  },
  {
    // Firebase Analytics protobuf schema (community-reverse-engineered).
    // The protobufjs runtime loader reads this at decode time, so it
    // must live next to the compiled JS.
    from: resolve(root, "src", "normalizers", "firebase", "app-measurement.proto"),
    to: resolve(root, "dist", "normalizers", "firebase", "app-measurement.proto")
  }
];

for (const item of items) {
  await mkdir(dirname(item.to), { recursive: true });
  await copyFile(item.from, item.to);
  process.stdout.write(`copied: ${item.from} -> ${item.to}\n`);
}
