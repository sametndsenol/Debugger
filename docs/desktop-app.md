# analytics-test desktop app

The desktop build wraps the existing setup wizard + local HTTP UI in an
Electron shell so you can install and use `analytics-test` without
touching a terminal.

There is no second product — the desktop app reuses the exact same setup
server and proxy that the CLI uses. Anything you can do in the browser
wizard, you can do in the desktop app.

## Install (Windows)

Two artifacts are produced by `npm run dist`:

| Artifact | Path | When to use |
| --- | --- | --- |
| `Analytics Test-<version>-x64.exe` | `dist-installer/` | Normal install. NSIS wizard, picks an install location, creates Start Menu + desktop shortcuts. |
| `Analytics Test-<version>-portable.exe` | `dist-installer/` | No install — double-click to run. Stores its config under `%APPDATA%\Analytics Test\` just like the installed version. |

Neither artifact is code-signed yet. Windows SmartScreen will warn on
first launch — click "More info → Run anyway". To suppress the warning
in production, set the `CSC_LINK` + `CSC_KEY_PASSWORD` env vars before
running `npm run dist` and electron-builder will sign the executables.

## First launch

On first launch the app:

1. Creates `%APPDATA%\Analytics Test\` (the Electron `userData` dir).
2. Writes a default `analytics-test.config.yaml` there if one does not
   already exist.
3. Boots the local setup server on `http://localhost:9080`.
4. Opens a BrowserWindow pointed at that URL.

The window shows the home dashboard. From there you can:

- Start / stop the capture proxy (not auto-started — you control it).
- Open the Android or iOS setup wizard.
- Download the mitmproxy CA cert.
- See past test reports (anything in `<userData>/reports/`).

## What still needs to be installed by the user

The desktop app does **not** bundle:

- `mitmdump` (mitmproxy). Install via `pip install mitmproxy`. The
  home page will surface a warning until it's on PATH and reachable.
- `adb` (Android Platform Tools). Required only if you want auto-proxy
  on an Android emulator.
- `maestro`. Required only if you want to drive an app through a flow.

The CLI `analytics-test doctor` command still works inside the user
data folder — open a terminal in `%APPDATA%\Analytics Test\` and run
`analytics-test doctor` to get a checklist.

## Where do reports come from?

The desktop app currently surfaces reports — it doesn't run flows
itself. To produce a report:

1. Open a terminal in `%APPDATA%\Analytics Test\` (or anywhere a
   `analytics-test.config.yaml` exists).
2. Run `analytics-test run --platform android --app <apk> --flow <flow.yaml> --expect <expect.yaml>`.
3. The run writes a `report.json` + `report.html` into
   `%APPDATA%\Analytics Test\reports\<runId>\`.
4. The desktop app's home + `/reports` views pick it up immediately.

A future iteration will add a "Run flow" page directly inside the GUI.

## Updating the desktop app

Re-running the NSIS installer with a newer version overwrites the
program files but **keeps your `%APPDATA%\Analytics Test\` directory**,
so config + reports survive upgrades.

## Build from source

```powershell
npm install
npm run build:all
npm run electron:dev          # development boot (no installer)
npm run dist                  # NSIS installer + portable .exe in dist-installer/
npm run dist:installer        # NSIS only
npm run dist:portable         # portable .exe only
```

The packaged app ships:

- `dist/` — compiled CLI / wizard JS (inside the asar archive).
- `dist-electron/` — compiled Electron main / preload (inside the asar archive).
- `templates/` — flow + expectation + Android/iOS snippets, copied to
  `<resourcesPath>/templates/` (outside asar, so users can copy from it).
- `capture-script.py` — the mitmproxy capture addon, copied to
  `<resourcesPath>/capture-script.py` so `mitmdump` can read it from a
  real filesystem path.

## Architecture (one paragraph)

The Electron main process is a thin host that boots the existing setup
wizard in "server-only" mode (`autoStartProxy: false`,
`printTerminalUi: false`). The wizard starts a local HTTP server on the
configured port, and the BrowserWindow loads
`http://localhost:<webPort>/`. All UI lives in the server's HTML +
inline scripts — no React, no framework, no bundler in the renderer.
IPC is intentionally minimal: a preload bridge exposes `getShellInfo`
and `openExternal`, and that is the entire surface.
