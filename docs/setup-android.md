# Android setup walkthrough (Windows)

This is the path the `doctor` command verifies. Follow top-to-bottom on a
fresh Windows machine and you'll have a working `analytics-test run`.

## 1. Install Node 20+

```powershell
# either install from nodejs.org, or via nvm-windows:
nvm install 20
nvm use 20
node --version    # v20.x or higher
```

## 2. Install Android Platform Tools (`adb`)

```powershell
# Chocolatey
choco install adb

# OR manually
# 1) Download platform-tools-latest-windows.zip from
#    https://developer.android.com/tools/releases/platform-tools
# 2) Unzip to C:\Android\platform-tools
# 3) Add C:\Android\platform-tools to PATH
adb --version
```

## 3. Install an Android Emulator

Easiest: install Android Studio, then **Device Manager → Create device →
choose a Pixel image + API 33+**. Boot it once so the system image is
ready. After that you can keep using just the emulator binary:

```powershell
emulator -list-avds
emulator -avd Pixel_API_33
```

Verify:

```powershell
adb devices       # should show one device in state 'device'
```

## 4. Install Maestro

Maestro needs JDK 11+. If `java -version` reports JDK 8 (which the bundled
Java often is), install a newer JDK first:

```powershell
choco install temurin17
```

Then install Maestro:

```powershell
iwr -useb https://get.maestro.mobile.dev | iex
maestro --version
```

## 5. Install mitmproxy

```powershell
pip install mitmproxy
mitmdump --version
```

Start it once to generate the CA cert (Ctrl+C to exit):

```powershell
mitmdump --listen-port 8080
# Cert generated at %USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer
```

## 6. Trust the mitmproxy CA on the emulator

```powershell
adb push $env:USERPROFILE\.mitmproxy\mitmproxy-ca-cert.cer /sdcard/
```

On the emulator:

```
Settings → Security → Encryption & credentials →
Install a certificate → CA certificate → /sdcard/mitmproxy-ca-cert.cer
```

## 7. Add the debug network-security-config to your app

`analytics-test init` writes a ready-to-use file at
`android-snippets/network_security_config.xml`. Copy into your app:

```
app/src/debug/res/xml/network_security_config.xml
```

And reference it from your **debug** AndroidManifest:

```xml
<application
    android:networkSecurityConfig="@xml/network_security_config"
    tools:replace="android:networkSecurityConfig">
</application>
```

Rebuild a debug APK and drop it in `./apps/`.

## 8. Verify

```powershell
node ./dist/cli/index.js doctor --platform android
```

Every line should be `PASS`. `WARN` is acceptable for the CA-cert check
once you've completed step 6 — its hint stops applying after install.

## 9. Run

```powershell
node ./dist/cli/index.js run `
  --platform android `
  --app .\apps\app-debug.apk `
  --flow .\flows\example-login.yaml `
  --expect .\expectations\example-login.yaml
```

Reports land in `reports/<runId>/`. Open `report.html` in your browser.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `adb devices` shows `unauthorized` | USB-debugging not authorized on the phone | Accept the dialog on the device |
| `mitmdump` exits immediately on Windows | Port 8080 already in use | Change `proxy.port` in the config; doctor will warn you |
| All HTTPS requests appear as TLS handshake errors in `proxy.log` | CA cert not trusted by the app | Re-check step 7 (network-security-config) and step 6 (cert install) |
| Firebase requests captured but `event` is `unknown` | Production-mode protobuf payload | Enable debug analytics: `adb shell setprop debug.firebase.analytics.app <package>` and rebuild with the `DebugAnalyticsAdapter` |
| `0 events captured` | Emulator using HTTPS shortcut path that bypasses the proxy | Confirm proxy with `adb shell settings get global http_proxy` (should print `10.0.2.2:8080`) |
