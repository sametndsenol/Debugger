# Peek

**A free, open-source desktop tool for inspecting mobile analytics SDK traffic — live.**

Point your phone (or emulator) at it and watch every analytics event fly by,
already decoded and grouped: Firebase, GA4, Adjust, AppsFlyer, Meta/Facebook,
TikTok, Insider, Amplitude, Dataroid — plus a raw view for everything else. It's the kind
of tool you reach for when you need to answer *"is the SDK actually sending
what we think it's sending?"* without shipping a build to a data team.

It bundles everything it needs (**mitmproxy** for HTTPS capture and **adb** for
Android) — no Python, no SDK, no separate install. Download, run, scan a QR.

> ⚠️ **Unsigned builds.** There is no Apple Developer / Windows code-signing
> certificate behind this project (yet), so the OS will warn you the first time
> you run it. It's safe — the code is right here — you just have to click past
> the warning once. See [Installing](#installing).

> ☕ **Peek is free.** If it saved you some time, you can
> [buy me a coffee through GitHub Sponsors](https://github.com/sponsors/sametndsenol).

---

## What it does

- **Live capture & decode.** HTTPS traffic is intercepted by a bundled
  mitmproxy and normalized per vendor. Firebase/GA4 protobuf is decoded;
  Adjust `/attribution` responses (campaign / adgroup / tracker) are surfaced;
  Facebook `custom_events` are split into individual events; empty params are
  shown as `null` instead of vanishing.
- **A real-time UI.** A local web console (opened inside the app window) with
  per-vendor tabs, parameter grouping, an event-velocity sparkline, search,
  right-click copy, and raw request/response bodies.
- **Two Android paths.** Proxy (all SDKs, needs a trusted CA) *and* a
  proxy-free Firebase/GA4 path that reads the SDK's own debug logs over
  `adb logcat` — works on any device, even release builds.
- **Zero external install.** `mitmdump` and `adb` ship inside the app. Its own
  branded CA is generated locally with node-forge (no OpenSSL).
- **One-click rooted-Android / emulator setup.** Installs the CA into the
  **system** trust store over adb, sets the proxy, and starts capture — the
  same trick HTTP Toolkit uses, so apps that ignore user certs (everything on
  Android 7+) are still decryptable.
- **AI Validate.** Paste a tracking document, turn it into a spec with your own AI
  key, then check live events against it (the comparison runs locally).
- **CLI too.** The same engine runs headless for CI (`analytics-test run …`),
  with YAML expectations and JSON/HTML reports.

### Supported vendors

Firebase Analytics · Google Analytics 4 · Adjust · AppsFlyer · Meta / Facebook ·
TikTok · Insider · Amplitude · Dataroid — everything else shows in an **Other** tab with
the decoded raw body.

---

## Installing

Grab the latest build from the [**Releases**](https://github.com/sametndsenol/Debugger/releases)
page (or build it yourself — see [From source](#from-source)).

- **`Peek-<version>-x64.exe`** — Windows installer (recommended; opens
  instantly, one-time install).
- **`Peek-<version>-portable.exe`** — single-file, no install (each
  launch extracts to a temp dir, so first paint is a little slower).
- **`Peek-<version>-arm64.dmg`** — macOS on Apple Silicon (a `.zip` is also
  attached). Intel Macs: build from source.

### Getting past the "unsigned app" warning

The app is not code-signed, so:

**Windows (SmartScreen):** you'll see *"Windows protected your PC."*
→ Click **More info** → **Run anyway**.

**macOS (Gatekeeper):** *"cannot be opened because the developer cannot be
verified."*
→ Try to open it once, then go to *System Settings → Privacy & Security* and click
**Open Anyway** (only needed once). Or run:
`xattr -dr com.apple.quarantine "/Applications/Peek.app"`.

This warning is purely about the missing signature, not about what the app does.
The full source is in this repo; you can also build it yourself.

---

## Quick start

1. **Launch the app.** It opens a local console and shows a QR + your LAN IP.
2. **Pick a platform** under *Device setup*.
3. **Point the device at the proxy** and **trust the CA** (steps below).
4. Open **Live debug** and use your app — events stream in.

> 💡 The computer and the phone must be on the **same Wi-Fi**. If you switch
> networks, hit **Refresh IP** so the phone gets the new address.

### iOS (physical device or simulator)

iOS *does* trust user-installed CAs once you enable full trust, so no jailbreak
is needed:

1. Device setup → **iOS**. Scan the QR on the iPhone.
2. **Download** the CA profile and install it
   (*Settings → General → VPN & Device Management*).
3. **Enable full trust**: *Settings → General → About → Certificate Trust
   Settings* → turn the profile **on**.
4. **Set the Wi-Fi proxy** manually: *Settings → Wi-Fi → (i) → Configure Proxy →
   Manual* → Server = your LAN IP, Port = `2000`.
5. Open Live debug — all vendors decrypt.

### Android emulator (one click)

On an emulator you can install a **system** cert, so *everything* is captured:

1. Start the emulator (a *Google APIs* image — `adb root` must work; Play Store
   images are locked down).
2. Device setup → **Android** → **Fully prepare emulator (proxy + system CA)**.
   This starts the proxy, points the emulator at it, and installs the CA into
   the system store.
3. **Fully restart** the app under test, then open Live debug.

### Android — rooted physical device

Same idea, done in steps: connect over USB / wireless-debugging QR, then
**Install CA as system cert (root)**, set the Wi-Fi proxy, restart the app.
Uses `adb root` or Magisk `su`; the system store is modified via a non-destructive
tmpfs overlay (gone on reboot).

### Android — no root, no proxy (Firebase/GA4 only)

For release apps you can't MITM, read Firebase's own debug logs instead:
Device setup → **Android** → connect the device → enter the app's package name →
**Start Firebase capture**. Events arrive via `adb logcat` — no cert, no proxy.
(Firebase/GA4 only; other SDKs don't log verbosely enough for this.)

---

## Why some SDKs "don't show up"

Apps targeting **Android 7+ (API 24+) ignore user-installed CAs** — they only
trust the *system* store. So if you install the cert the normal way (Settings →
install certificate) the proxy can't decrypt Adjust/AppsFlyer/Facebook and you
see nothing. The fix is a **system** cert, which needs root (emulator or rooted
phone). That's exactly what the one-click / "install into system store" buttons
do. On **Android 14+** the store moved into an APEX mount and a plain overlay
may not reach running apps — a Magisk cert module is the reliable route there.

iOS is different: it honors user CAs once you toggle *full trust*, so the manual
iOS flow captures everything without jailbreak.

---

## From source

```bash
git clone https://github.com/sametndsenol/Debugger.git
cd Debugger
npm install

npm run build:all      # compile TS + Electron
npm test               # unit tests (vitest)
npm run typecheck

# run the desktop app in dev
npm run electron:dev

# build Windows installer + portable (downloads mitmdump + adb into resources-bin)
npm run dist
```

Node 20+ required. The build downloads a standalone `mitmdump` and Android
platform-tools (`adb`) and stages them in `resources-bin/` so the packaged app
needs nothing else. macOS builds: `npm run dist:mac`.

### CLI

The same engine runs headless:

```bash
node ./dist/cli/index.js init                      # scaffold config + samples
node ./dist/cli/index.js setup android             # QR wizard in the terminal
node ./dist/cli/index.js run --platform android \
  --app ./apps/app-debug.apk \
  --flow ./flows/purchase.yaml \
  --expect ./expectations/purchase.yaml            # drive via Maestro + validate
```

Exit codes: `0` all expectations passed · `1` one or more failed · `2` the run
itself errored. See `src/cli/` for the full command set.

---

## How it works

```
Electron shell (electron/main.cts)
  └─ Setup wizard + local web server (src/setup/*)
       ├─ ProxyManager → bundled mitmdump + capture-script.py  → JSONL
       ├─ Normalizers  (src/normalizers/*)   → per-vendor NormalizedEvent
       ├─ Live UI       (src/setup/server/pages-live.ts)
       ├─ adb device control (src/device/*)  → proxy, system cert, logcat
       └─ CA generator  (node-forge, EKU-less, HTTP-Toolkit-compatible)
```

Captured requests are appended to a JSONL file by the mitmproxy addon, tailed by
`ProxyManager`, dispatched to the matching vendor normalizer, and pushed into an
in-memory ring buffer the Live UI polls.

---

## Disclaimer

This is a **debugging tool for traffic you own or are authorized to test**. It
performs a man-in-the-middle on HTTPS, which only works on devices you control
and have explicitly configured (installed the CA, set the proxy). Don't use it
against traffic or devices that aren't yours. Vendor names (Firebase, Adjust,
etc.) are used only to describe what the tool recognizes; this project is
independent and not affiliated with or endorsed by any of them.

## License

[Apache License 2.0](LICENSE). Third-party components (mitmproxy, adb, Electron,
and npm dependencies) keep their own licenses — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

<a name="türkçe"></a>
## Türkçe

**Mobil analitik SDK trafiğini canlı inceleyen, ücretsiz ve açık kaynak bir
masaüstü aracı.** Telefonu (veya emülatörü) proxy'ye yönlendirirsin, tüm
analitik event'leri çözülmüş ve gruplanmış halde anında görürsün: Firebase, GA4,
Adjust, AppsFlyer, Meta/Facebook, TikTok, Insider, Amplitude, Dataroid — gerisi için de
ham görünüm. İçinde **mitmproxy** (HTTPS yakalama) ve **adb** (Android) gömülü —
ekstra kurulum yok. İndir, çalıştır, QR okut.

> ⚠️ **İmzasız sürüm.** Apple Developer / Windows imzalama sertifikamız yok, o
> yüzden ilk açışta işletim sistemi uyarı verir. Zararlı değil — kod burada —
> sadece bir kez uyarıyı geç.

### Kurulum
[Releases](https://github.com/sametndsenol/Debugger/releases) sayfasından indir:
- **`...-x64.exe`** — kurulabilir (önerilir, anında açılır)
- **`...-portable.exe`** — tek dosya (her açılışta %TEMP%'e açıldığı için ilk açılış biraz yavaş)
- **`...-arm64.dmg`** — macOS, Apple Silicon (Intel Mac için kaynaktan derle)

**Windows uyarısını geçme:** *"Windows protected your PC"* → **More info** →
**Run anyway**.
**macOS:** bir kez açmayı dene, sonra *Sistem Ayarları → Gizlilik ve Güvenlik* →
**Yine de Aç** (bir kez yeterli).

### Hızlı başlangıç
1. Uygulamayı aç — QR ve LAN IP'n görünür. Bilgisayar ile telefon **aynı Wi-Fi'de** olmalı.
2. *Device setup*'tan platform seç.
3. Cihazı proxy'ye yönlendir + CA sertifikasına **güven ver**.
4. **Live debug**'ı aç, uygulamanı kullan — event'ler akmaya başlar.

Wi-Fi değişirse **Refresh IP** butonuna bas (telefon eski IP'ye bakıyorsa event kesilir).

### iOS
iOS, *tam güven* verildiğinde kullanıcı sertifikasına güvenir (jailbreak
gerekmez): profili kur (*Ayarlar → Genel → VPN & Cihaz Yönetimi*) → *Ayarlar →
Genel → Hakkında → Sertifika Güven Ayarları*'ndan aç → Wi-Fi proxy'sini elle
`LAN_IP:2000` yap. Hepsi çözülür.

### Android emülatör (tek tık)
*Google APIs* imajlı bir emülatörde (`adb root` çalışmalı): Device setup →
**Android** → **Fully prepare emulator**. Proxy + emülatör proxy'si + sistem
CA'yı kurar. Sonra test uygulamasını **tamamen kapatıp aç**.

### Android — neden bazı SDK'lar gelmiyor?
Android 7+ hedefleyen uygulamalar **kullanıcı** sertifikasına güvenmez, sadece
**sistem** sertifikasına güvenir. Ayarlar'dan elle kurduğun sertifikayı yok
sayarlar → Adjust/AppsFlyer/Facebook çözülemez. Çözüm sistem sertifikası, o da
root ister (emülatör veya rootlu telefon). Tek-tık / "sisteme kur" butonları tam
bunu yapıyor. **Android 14+**'te sistem store APEX'e taşındı; orada Magisk cert
modülü gerekebilir.

### Kaynaktan derleme
```bash
npm install
npm run electron:dev     # geliştirme
npm run dist             # Windows installer + portable
```

### Lisans
[Apache-2.0](LICENSE). Gömülü bileşenler kendi lisanslarını korur — bkz.
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
