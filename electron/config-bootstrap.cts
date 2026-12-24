// First-run config bootstrap for the Electron build.
//
// When the user installs the .exe and launches it, there is no
// analytics-test.config.yaml on disk yet. This module creates a sane
// default under app.getPath('userData') and returns the cwd to use for
// the wizard. The CLI bootstrap (`analytics-test init`) does the same
// for terminal users.
//
// We don't ship the full templates/* tree here — the user only needs the
// setup wizard to launch. They can copy flow + expectation snippets later
// from the templates/ extraResources directory if they want to run flows.

import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type BootstrapResult = {
  cwd: string;
  configPath: string;
  reportsDir: string;
  createdConfig: boolean;
};

// Written once so a value the user later sets by hand is never "migrated" back.
const MIGRATED_MARK = "# config-migrated: 1";

const DEFAULT_CONFIG_YAML = `${MIGRATED_MARK}
# analytics-test.config.yaml — created on first launch by the desktop app.
# You can edit any of these values; the app re-reads the file on start.

proxy:
  # 0.0.0.0 makes mitmproxy listen on every network interface so a phone
  # on the same Wi-Fi can reach it. Use 127.0.0.1 only if you're testing
  # against an emulator running on the same machine.
  host: "0.0.0.0"
  port: 2000
  captureTimeoutSeconds: 60
  captureGracePeriodSeconds: 5

android:
  # Replace with your real debug build's applicationId before running flows.
  packageName: "com.example.app"
  clearAppDataBeforeRun: true
  installBeforeRun: true
  setProxyAutomatically: true
  emulatorHostAlias: "10.0.2.2"

runner:
  type: "maestro"
  maestroBinary: "maestro"
  extraArgs: []

capture:
  vendors:
    - firebase
    - ga4
    - adjust
  includeUnknownRequests: false
  extraHosts: []
  logcatTag: "ANALYTICS_TEST"
  # Default ON: capture EVERY HTTPS request mitmproxy sees, not just known
  # analytics hosts — so nothing is missed if an SDK uses an unexpected host.
  # Known vendors land in their tabs; everything else shows under Other/Debug.
  # Set to false to capture only the known analytics hosts.
  captureAll: true

reports:
  outputDir: "./reports"
  html: true
  json: true
  raw: true

setup:
  webPort: 9080
  bindHost: "0.0.0.0"
  deepLinkScheme: "analytics-test"
  openBrowser: false
`;

export function bootstrapUserDir(userDataDir: string): BootstrapResult {
  const cwd = userDataDir;
  if (!existsSync(cwd)) mkdirSync(cwd, { recursive: true });

  const configPath = join(cwd, "analytics-test.config.yaml");
  let createdConfig = false;
  if (!existsSync(configPath)) {
    writeFileSync(configPath, DEFAULT_CONFIG_YAML, "utf8");
    createdConfig = true;
  } else {
    migrateConfig(configPath);
  }

  const reportsDir = resolve(cwd, "reports");
  if (!existsSync(reportsDir)) mkdirSync(reportsDir, { recursive: true });

  return { cwd, configPath, reportsDir, createdConfig };
}

// One-shot, conservative migrations for configs written by older builds.
// We only touch values that exactly match a previous default — if the user
// changed them by hand we leave them alone.
function migrateConfig(configPath: string): void {
  try {
    const original = readFileSync(configPath, "utf8");
    if (original.includes(MIGRATED_MARK)) return;
    let next = original;

    // The proxy port default moved 8080 → 2000. Only rewrite the proxy
    // line (indented under `proxy:`), never the unrelated webPort: 9080.
    next = next.replace(/^(\s+)port:\s*8080\s*$/m, "$1port: 2000");

    // captureAll default flipped false → true (so traffic on unexpected
    // hosts is never silently dropped — it shows under Other/Debug). Old
    // configs written with the previous `captureAll: false` default would
    // otherwise stay stuck capturing only the firebase/ga4/adjust hosts.
    next = next.replace(/^(\s+)captureAll:\s*false\s*$/m, "$1captureAll: true");

    writeFileSync(configPath, `${MIGRATED_MARK}\n${next}`, "utf8");
  } catch {
    // Migration is best-effort; a malformed file will surface later when
    // the wizard tries to load it and reports a clear validation error.
  }
}
