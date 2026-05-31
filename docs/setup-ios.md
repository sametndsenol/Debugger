# iOS setup walkthrough

iOS cannot be automated end-to-end the way Android can. Apple does not let
arbitrary software change the Wi-Fi proxy or install/trust CA certificates
silently. analytics-test mitigates this with a guided wizard that surfaces
the proxy host/port + certificate as a QR code + downloadable file, and
walks you through the manual taps in Settings.

## Quickstart

```powershell
analytics-test init
analytics-test setup ios
```

`setup ios` will:

1. Detect your machine's LAN IPv4.
2. Generate the mitmproxy CA certificate (one-time) under `%USERPROFILE%\.mitmproxy\`.
3. Start mitmproxy on `0.0.0.0:8080`.
4. Start a local web server on `0.0.0.0:9080` and print a QR pointing at
   `http://<LAN_IP>:9080/setup/ios`.
5. Print the same URL + Proxy host/port in copy-friendly form.

Scan the QR on the iPhone with the Camera app. Follow the steps the page
gives you (the same ones below).

## Manual steps the page walks you through

### 1. Install the mitmproxy CA profile

- Tap the **Download mitmproxy-ca-cert.cer** button on the setup page.
- iOS will warn that a profile was downloaded.
- Open **Settings → General → VPN & Device Management**, tap **mitmproxy**,
  tap **Install**, enter your passcode, tap **Install** again to confirm.

### 2. Enable full trust

- Open **Settings → General → About → Certificate Trust Settings**.
- Toggle the **mitmproxy** entry **ON**. iOS will warn that this allows
  third-party servers to read your traffic — accept, because this is debug.

> **HTTPS capture will not work** until step 2 is complete.

### 3. Set the Wi-Fi proxy (manual — Apple requires it)

- Open **Settings → Wi-Fi**, tap the **(i)** next to your active network.
- Scroll to **HTTP Proxy → Configure Proxy → Manual**.
- **Server**: the LAN IP the setup page printed (e.g. `192.168.1.24`).
- **Port**: `8080` (or whatever `proxy.port` is in your config).
- **Authentication**: off. Tap **Save**.

### 4. Open the debug app and test

- Launch your app. Trigger a flow that fires analytics events.
- Back on the setup page, tap **Test connection**. It waits up to 10s for
  new captured requests and reports:
  - Proxy running
  - CA certificate generated
  - Traffic reaching the proxy
  - Vendor event recognized

If any step fails you get a `N thing(s) left` summary with the exact missing
item.

## Running a test

After `setup ios` is done (keep that terminal open — the proxy is the same
process), open another shell and run:

```powershell
analytics-test run `
  --platform ios `
  --flow .\flows\example-login.yaml `
  --expect .\expectations\example-login.yaml
```

`--platform ios` skips ADB / install / clear (none are usable on iOS).
The orchestrator starts its own mitmproxy on the same port for the run
duration — make sure the `setup ios` process is **stopped** before running,
or pass a different `proxy.port` for the run.

> Tip: you can keep the long-running `setup ios` wizard for re-onboarding
> devices and use `analytics-test proxy clear` + the `run` command for the
> actual test cycles.

## Tear-down

iOS proxy doesn't auto-clear. When you're done testing, on the iPhone:

- **Settings → Wi-Fi → (i) → Configure Proxy → Off**.

If you also want to revoke the cert (e.g. switching to a different CA):

- **Settings → General → VPN & Device Management**, tap the mitmproxy
  profile, tap **Remove Profile**.

`analytics-test proxy clear` will remind you of these steps explicitly.

## Debug-only configuration

iOS doesn't have a `network_security_config.xml` equivalent — your app
trusts user-installed CAs once they're enabled in **Certificate Trust
Settings**. If your analytics SDKs do certificate pinning, you must disable
it for the debug target. See `ios-snippets/AnalyticsTestDebug.swift` for a
`#if DEBUG` scaffold and a deep-link handler that consumes
`analytics-test://debug?proxyHost=...&proxyPort=...`.

Never ship debug-trust or proxy-hint code in a release build — wrap
everything in `#if DEBUG`.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Test connection` says no traffic | Wi-Fi proxy not set on the iPhone | Re-do step 3 |
| Traffic captured but every event is `unknown` | Cert trust not enabled — TLS handshake failed, mitmproxy can only see CONNECT lines | Step 2 |
| `Test connection` says no vendor event | App fired no analytics event during the 10s window | Trigger an event in the app, retry |
| iPhone can't open the QR URL | Phone and computer on different networks | Same Wi-Fi SSID, or share over a hotspot |
| Maestro tests run but no captures | proxy.port collision between setup wizard and run | Stop `setup ios` first, then run |
