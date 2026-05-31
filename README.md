# analytics-test

Automated analytics SDK event testing for native Android and iOS apps.
Drives the app via Maestro, captures network traffic with mitmproxy,
normalizes vendor payloads (Firebase Analytics, GA4, Adjust), validates
them against a YAML expectation file, and emits a JSON + standalone HTML
report.

There are two ways to use it: a **CLI** (`analytics-test ...`) and a
**desktop app** (Windows .exe — installer or portable). Both share the
same setup wizard and reports. The desktop app is built for users who
shouldn't have to open a terminal; it boots the same local web wizard
the CLI does, just inside an Electron window. See
[docs/desktop-app.md](docs/desktop-app.md) for the desktop quickstart
and `npm run dist` for building the installer.

Onboarding a real phone (iOS *or* Android) is QR-driven via a local web
wizard:

```
analytics-test setup android    # or: setup ios
```

prints a QR pointing at `http://<LAN_IP>:9080/setup/<platform>`. Scan with
the phone, follow the guided steps, then run tests.

```
analytics-test run \
  --platform android \
  --app ./apps/app-debug.apk \
  --flow ./flows/purchase.yaml \
  --expect ./expectations/purchase.yaml
```

```
PASS Maestro flow completed
PASS firebase.purchase [firebase-purchase]
PASS adjust.event:abc123 [adjust-purchase]
FAIL adjust.session [adjust-session]
  <event> received: adjust.session not received within 30s
```

`reports/<runId>/report.html` opens offline; `report.json` is CI-friendly.

---

## Prerequisites

This CLI orchestrates real tools — it does not simulate them. You need:

| Tool | Why | Install |
| --- | --- | --- |
| Node 20+ | runs this CLI | https://nodejs.org |
| `adb` (Android Platform Tools) | install/clear app, set emulator proxy | https://developer.android.com/tools/releases/platform-tools |
| Android Emulator (API 26+) | runs the app under test | Android Studio → Device Manager, OR `sdkmanager "system-images;..."` |
| Maestro | drives the app per `flows/*.yaml` | https://maestro.mobile.dev/getting-started/installing-maestro |
| mitmproxy (`mitmdump`) | HTTPS capture | `pip install mitmproxy` |

Run `analytics-test doctor --platform android` after install to verify.

### Windows quickstart

```powershell
# Platform tools
choco install adb

# Maestro (requires JDK 11+)
iwr -useb https://get.maestro.mobile.dev | iex

# mitmproxy
pip install mitmproxy

# Generate the mitmproxy CA cert
mitmdump  # exit with Ctrl+C; cert lands at %USERPROFILE%\.mitmproxy\
```

---

## Install + first project

```bash
npm install
npm run build
node ./dist/cli/index.js init
```

That writes:

```
analytics-test.config.yaml
flows/example-login.yaml
expectations/example-login.yaml
android-snippets/network_security_config.xml
android-snippets/AndroidManifest.debug.snippet.xml
android-snippets/DebugAnalyticsAdapter.kt
apps/
reports/
```

To install the CLI globally so `analytics-test` is on your PATH:

```bash
npm link
```

---

## Making your app testable

For mitmproxy to decrypt HTTPS analytics traffic, your **debug** build must
trust user-installed CAs. The init step drops a ready-to-use snippet at
`android-snippets/network_security_config.xml`. Copy it into your app:

```
app/src/debug/res/xml/network_security_config.xml
app/src/debug/AndroidManifest.xml   ← reference the file above
```

Then install the mitmproxy CA on the emulator:

```bash
# Start mitmdump once to generate the cert
mitmdump --listen-port 8080

# Push and install
adb push %USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer /sdcard/
# On the emulator: Settings → Security → Encryption & credentials →
# Install a certificate → CA certificate → /sdcard/mitmproxy-ca-cert.cer
```

If the SDK uses certificate pinning, disable pinning in debug builds (see
`android-snippets/DebugAnalyticsAdapter.kt` for an in-app log fallback that
works even when MITM is blocked).

---

## Configuration

`analytics-test.config.yaml` ([schema](src/config/schema.ts)):

```yaml
proxy:
  host: "127.0.0.1"
  port: 8080
  captureGracePeriodSeconds: 5

android:
  packageName: "com.company.app"
  clearAppDataBeforeRun: true
  installBeforeRun: true
  setProxyAutomatically: true
  emulatorHostAlias: "10.0.2.2"
  # serial: "emulator-5554"     # required if more than one device is online

runner:
  type: "maestro"
  maestroBinary: "maestro"
  extraArgs: []

capture:
  vendors: [firebase, ga4, adjust]
  includeUnknownRequests: false
  extraHosts: []
  logcatTag: "ANALYTICS_TEST"

reports:
  outputDir: "./reports"
  html: true
  json: true
  raw: true
```

Unknown keys are rejected loudly — typos won't silently slip through.

---

## Writing expectations

```yaml
flow: purchase
timeoutSeconds: 45

expect:
  - id: firebase-purchase
    vendor: firebase
    event: purchase
    withinSeconds: 20
    params:
      currency:   { required: true, equals: TRY }
      value:      { required: true, type: number, min: 1 }
      transaction_id: { required: true, matches: "^ORD-[0-9]+$" }
      payment_type:   { required: true, oneOf: [credit_card, debit_card, wallet] }

  - id: adjust-purchase
    vendor: adjust
    event: event:abc123
    withinSeconds: 20
    token: { equals: abc123 }
    duplicate: forbid
    params:
      revenue:  { required: true, type: number, min: 1 }
      currency: { required: true, equals: TRY }
      order_id: { required: true, matches: "^ORD-[0-9]+$" }
```

Available matchers: `required`, `type`, `equals`, `notEquals`, `oneOf`,
`matches`, `min`, `max`, `contains`, `allowNull`. See
[expectation-schema.ts](src/validator/expectation-schema.ts) for the source
of truth.

---

## CLI

```text
analytics-test init [-f]

analytics-test doctor --platform <android|ios> [--config <path>] [--json] [--fix]

analytics-test setup device       # generic wizard, opens picker page
analytics-test setup android      # Android-focused: QR + cert + auto adb proxy
analytics-test setup ios          # iOS-focused: cert + manual Wi-Fi proxy guide

analytics-test proxy start        # foreground mitmdump with live captured-count
analytics-test proxy clear        # clear adb http_proxy + iOS manual reminder

analytics-test run
  --platform <android|ios>
  --app    <path-to-apk-or-app>
  --flow   <path-to-flow.yaml>
  --expect <path-to-expect.yaml>
  [--config <path>]

analytics-test normalize --raw <jsonl> --out <json> [--include-unknown]

analytics-test validate --events <json> --expect <yaml>
  [--out <result.json>] [--run-started-at <iso>]
```

Exit codes: `0` = all expectations passed, `1` = one or more failed,
`2` = the run itself errored (missing tool, bad config, etc.).

## Guided device setup

For both platforms the recommended onboarding is the wizard, not manual
edits:

```bash
analytics-test setup android   # or: setup ios
```

This:

1. Starts mitmproxy (generating the CA cert the first time).
2. Starts a local web server (`http://0.0.0.0:9080`) and prints a QR.
3. Prints the LAN IP + proxy host:port in copy-friendly form.
4. For Android emulators, runs `adb shell settings put global http_proxy …`
   automatically.
5. Holds the process open so the phone can poll for live status.
6. On Ctrl+C, stops mitmproxy and clears the emulator proxy.

The setup page exposes:

| Section | What it does |
| --- | --- |
| Setup URL + QR | scan with the phone camera |
| CA cert download | iOS profile / Android `.cer`, served at `/cert/mitmproxy-ca.cer` |
| Proxy host + port | copy-friendly for iOS Wi-Fi → HTTP Proxy → Manual |
| Deep-link QR | Android: `analytics-test://debug?proxyHost=…&proxyPort=…` |
| Live status | proxy running, captured-count, last vendor event, adb devices |
| Test connection | waits 10s for new traffic, reports a 4-point checklist |
| Snippets | `network_security_config.xml`, AndroidManifest, Kotlin/Swift |

See [docs/setup-android.md](docs/setup-android.md) and
[docs/setup-ios.md](docs/setup-ios.md) for full walkthroughs.

---

## Reports

Every `run` writes a directory under `reports/`:

```
reports/<runId>/
├── report.html              ← open in a browser, no internet required
├── report.json              ← machine-readable, CI parses this
├── normalized-events.json   ← every event after vendor normalization
├── raw-requests.jsonl       ← every captured HTTPS request, base64 body
├── raw-requests.har.jsonl   ← alias for ingestion tools that look for .har
├── flow.log                 ← Maestro stdout/stderr
├── proxy.log                ← mitmdump stdout/stderr
└── context.json             ← run inputs, paths, config snapshot
```

The JSON schema is stable (`schemaVersion: 1`); fields will be added, never
removed without a major version bump.

---

## How it works

```
analytics-test CLI
├── Orchestrator  (src/orchestrator/run-test.ts)
├── Device Manager (src/device/android-device-manager.ts)         [adb]
├── Proxy Capture  (src/proxy/mitmproxy-runner.ts + capture-script.py)
├── App Runner     (src/runner/maestro-runner.ts)                 [maestro]
├── Normalizer     (src/normalizers/*)                            [pure]
├── Validator      (src/validator/*)                              [pure]
└── Reporter       (src/reporter/*)
```

1. CLI parses flags, builds a `RunContext` (run id, output paths).
2. `doctor`-style pre-flight checks `adb`, `maestro`, `mitmdump` exist.
3. `MitmproxyRunner` starts `mitmdump` with the capture addon and waits for
   the TCP listener to bind.
4. `AndroidDeviceManager` sets the emulator's HTTP proxy to
   `<emulatorHostAlias>:<port>`, installs the APK, clears app data.
5. A `logcat` tail starts for the debug-adapter fallback.
6. `MaestroRunner` runs the flow YAML and waits for the exit code.
7. After a grace period, mitmproxy is stopped and the JSONL is read back.
8. Each captured request is dispatched to the matching vendor normalizer.
9. The expectation YAML is parsed, matched against the normalized stream,
   and a `ValidationResult` is produced.
10. JSON + HTML reports are written; terminal prints a pass/fail summary.
11. `finally`: emulator proxy is cleared, mitmproxy is killed.

---

## Subagents

`.claude/agents/` contains specialized subagent definitions you can invoke
from Claude Code when extending this project:

| Subagent | Use for |
| --- | --- |
| `normalizer-engineer` | new vendor parser, fixture coverage |
| `validator-engineer`  | matcher rules, expectation schema changes |
| `device-integrator`   | adb commands, emulator proxy edge cases |
| `proxy-engineer`      | mitmproxy lifecycle, capture-script.py |
| `reporter-builder`    | terminal / JSON / HTML report changes |
| `doctor-runner`       | environment checks |

## Recommended workflows

### Android, emulator (fully automated)

```powershell
analytics-test init
emulator -avd <your-avd>
analytics-test setup android    # auto-sets emulator proxy via adb
# In a second terminal:
analytics-test run --platform android `
  --app .\apps\app-debug.apk `
  --flow .\flows\login.yaml `
  --expect .\expectations\login.yaml
```

### Android, physical device

```powershell
analytics-test init
analytics-test setup android
# Scan the QR on the phone, install the cert, install the debug APK manually
analytics-test run --platform android `
  --flow .\flows\login.yaml `
  --expect .\expectations\login.yaml
```

### iOS

```powershell
analytics-test init
analytics-test setup ios
# Scan QR, install profile, full-trust the cert, set Wi-Fi proxy manually
analytics-test run --platform ios `
  --flow .\flows\login.yaml `
  --expect .\expectations\login.yaml
```

---

## Development

```bash
npm install
npm run dev -- --help      # run TS directly via tsx
npm test                    # vitest unit tests
npm run typecheck
npm run build               # emits dist/
```

---

## Limitations (intentional, not stubbed)

- iOS is out of scope for this MVP — the architecture is adapter-shaped so
  an `IosDeviceManager` can be added without touching the validator,
  reporter, or normalizer.
- Production Firebase payloads using protobuf are not decoded — analytics
  data hits the `unknown` event for visibility, and the
  `DebugAnalyticsAdapter` logcat fallback is the reliable path.
- Firebase / GA4 cert pinning bypass is the app developer's responsibility;
  `analytics-test` will not patch APKs.

---

## License

MIT.
