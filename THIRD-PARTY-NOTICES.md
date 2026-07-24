# Third-Party Notices

Analytics Test bundles and depends on third-party software. Each component is
distributed under its own license, reproduced or referenced below. This file is
provided to satisfy the attribution requirements of those licenses.

## Bundled binaries (shipped inside the installer/portable)

| Component | Purpose | License | Source |
|---|---|---|---|
| **mitmproxy** (`mitmdump`) | HTTPS interception proxy | MIT | https://github.com/mitmproxy/mitmproxy |
| **Android SDK Platform-Tools** (`adb` + `AdbWinApi.dll`, `AdbWinUsbApi.dll`) | Android device control | Apache-2.0 (© Google LLC) | https://developer.android.com/tools/releases/platform-tools |

The bundled binaries are downloaded unmodified at build time
(`scripts/fetch-mitmproxy.cjs`, `scripts/fetch-adb.cjs`) and redistributed as-is.
Their use of the Android SDK Platform-Tools is subject to the Android Software
Development Kit License Agreement in addition to Apache-2.0.

## Runtime / build dependencies (npm)

| Package | License |
|---|---|
| electron | MIT |
| node-forge | BSD-3-Clause OR GPL-2.0 (used under BSD-3-Clause) |
| protobufjs | BSD-3-Clause |
| qrcode | MIT |
| commander | MIT |
| execa | MIT |
| nanoid | MIT |
| picocolors | ISC |
| yaml | ISC |
| zod | MIT |
| typescript | Apache-2.0 |
| vitest | MIT |
| electron-builder | MIT |
| tsx | MIT |

The complete, authoritative license text for every npm dependency (including
transitive ones) is available in each package's folder under `node_modules/`.

## Firebase Analytics protobuf schema

`src/normalizers/firebase/app-measurement.proto` is a community
reverse-engineered description of the Firebase/GA4 `app-measurement` wire
format, used only to decode traffic for inspection. It is not an official
Google artifact and is not affiliated with or endorsed by Google.

## Trademarks

Firebase, Google Analytics (GA4), Android, and Apple/iOS are trademarks of
their respective owners. Adjust, AppsFlyer, Meta/Facebook, TikTok, Insider, and
Amplitude are trademarks of their respective owners. This project is an
independent tool and is not affiliated with, endorsed by, or sponsored by any
of them. Vendor names are used only to describe the analytics traffic the tool
can recognize.
