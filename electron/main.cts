// Electron main entry point.
//
// What this does:
//   1. Enforces a single-instance lock so launching the .exe twice just
//      focuses the existing window instead of starting a second proxy.
//   2. Bootstraps a user-data directory with a default config on first
//      launch (similar to `analytics-test init`, but minimal).
//   3. Opens the BrowserWindow IMMEDIATELY with a loading screen so the
//      user sees something the moment they double-click — booting the
//      wizard (port checks, CA cert, proxy availability) can take a couple
//      of seconds and a blank/no window felt like "the app won't open".
//   4. Dynamically imports the compiled ESM setup wizard from dist/ and
//      boots it in server-only mode (no auto-proxy, no terminal UI), then
//      navigates the already-visible window to the setup home page.
//   5. On quit, gracefully shuts the wizard down so mitmproxy and adb
//      proxy state are cleaned up.

import { app, BrowserWindow, Menu, ipcMain, shell } from "electron";
import { join, resolve } from "node:path";
import { appendFileSync, mkdirSync } from "node:fs";
import { bootstrapUserDir } from "./config-bootstrap.cjs";
import { loadWizardModules, type WizardHandle } from "./server-host.cjs";
import { buildAppMenu } from "./menu.cjs";

function logToFile(line: string): void {
  try {
    const dir = app.getPath("userData");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "main-process.log"), `[${new Date().toISOString()}] ${line}\n`, "utf8");
  } catch {
    /* best-effort */
  }
}

process.on("uncaughtException", (err) => {
  logToFile(`uncaughtException: ${err?.stack ?? err}`);
});
process.on("unhandledRejection", (reason) => {
  logToFile(`unhandledRejection: ${(reason as Error)?.stack ?? String(reason)}`);
});

let mainWindow: BrowserWindow | null = null;
let wizard: WizardHandle | null = null;
let shuttingDown = false;
let bootstrapPaths: ReturnType<typeof bootstrapUserDir> | null = null;

// The app used to be called "Analytics Test". Keep using that data folder so
// existing settings, captures and saved Adjust names survive the rename. Must
// run before the single-instance lock, which lives inside userData.
app.setPath("userData", join(app.getPath("appData"), "Analytics Test"));

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    // Guard isDestroyed(): during shutdown the window is destroyed but the
    // process lingers briefly; a second double-click in that window would
    // otherwise call .show() on a dead object and throw "Object has been
    // destroyed" (logged on every multi-click). If there's no live window,
    // bring one back so the click isn't swallowed.
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else if (!shuttingDown) {
      void boot();
    }
  });

  app.whenReady().then(() => {
    void boot();
  });

  app.on("window-all-closed", () => {
    // Closing the window fully quits on every platform (no tray, no
    // background process). This also tears down mitmproxy + the adb proxy.
    void shutdownAndQuit();
  });

  app.on("before-quit", (e) => {
    if (shuttingDown) return;
    e.preventDefault();
    void shutdownAndQuit();
  });
}

async function boot(): Promise<void> {
  const userDataDir = app.getPath("userData");
  bootstrapPaths = bootstrapUserDir(userDataDir);

  ipcMain.handle("shell:getInfo", () => ({
    version: app.getVersion(),
    userDataDir,
    configPath: bootstrapPaths!.configPath
  }));
  ipcMain.handle("shell:openExternal", async (_evt, url: string) => {
    if (typeof url !== "string") return;
    if (!/^https?:\/\//i.test(url) && !url.startsWith("file://")) return;
    await shell.openExternal(url);
  });

  // 1. Create + show the window FIRST, with a loading screen, so the user
  //    sees immediate feedback on double-click. The wizard boot below can
  //    take a couple of seconds (port checks, CA cert gen, etc.).
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    show: false,
    backgroundColor: "#07060d",
    title: "Peek",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  Menu.setApplicationMenu(buildAppMenu(() => mainWindow, userDataDir));

  // Open external URLs (CA cert download, GitHub links, …) in the user's
  // default browser rather than navigating the in-app webview.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) || url.startsWith("file://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  await mainWindow.loadURL(loadingPage());

  // 2. Boot the wizard, then swap the loading screen for the real page.
  //    Resolve the mitmproxy capture script. In dev it lives next to the
  //    compiled wizard (dist/proxy/capture-script.py). When packaged it's
  //    copied via extraResources to <resourcesPath>/capture-script.py so it
  //    can be read from disk by the external mitmdump process.
  const proxyScriptPath = app.isPackaged
    ? join(process.resourcesPath, "capture-script.py")
    : resolve(__dirname, "..", "dist", "proxy", "capture-script.py");

  let setupUrl: string;
  try {
    const { wizard: wizardMod, loader } = await loadWizardModules();
    const config = await loader.loadConfig(undefined, bootstrapPaths.cwd);
    wizard = await wizardMod.startWizard({
      cwd: bootstrapPaths.cwd,
      config,
      focus: "device",
      autoStartProxy: false,
      printTerminalUi: false,
      proxyScriptPath
    });
    // Use localhost — the BrowserWindow runs on the same machine, no LAN
    // round-trip needed. The setup pages still surface the LAN URL for
    // the phone to scan.
    setupUrl = wizard.localUrl.replace(/\/setup\/?$/, "/");
  } catch (err) {
    const message = (err as Error).message;
    logToFile(`wizard boot FAILED: ${(err as Error).stack ?? message}`);
    // Fall back to a friendly inline error page when the wizard fails to
    // boot. Most likely cause: webPort (9080) already in use, or another
    // copy of analytics-test still running.
    setupUrl =
      "data:text/html;charset=utf-8," +
      encodeURIComponent(`<!DOCTYPE html><meta charset="utf-8" />
<title>Peek — failed to start</title>
<style>body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;margin:40px;color:#f4f4f5;background:#07060d}
pre{background:#fee2e2;color:#7f1d1d;padding:12px;border-radius:6px;white-space:pre-wrap}</style>
<h1>Peek could not start the setup server</h1>
<pre>${escapeHtml(message)}</pre>
<p>Check that this computer is connected to Wi-Fi or Ethernet, then quit and relaunch Peek.
If the message mentions a port or the config file, edit <code>${escapeHtml(bootstrapPaths.configPath)}</code>.</p>`);
  }

  // The user may have closed the loading window while the wizard was booting.
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await mainWindow.loadURL(setupUrl);
}

function loadingPage(): string {
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(`<!DOCTYPE html><html><head><meta charset="utf-8" />
<title>Peek</title>
<style>
  html,body{height:100%;margin:0}
  body{background:#07060d;color:#e5e7eb;font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;
       display:flex;align-items:center;justify-content:center;flex-direction:column;gap:22px}
  .spinner{width:46px;height:46px;border-radius:50%;border:4px solid rgba(148,163,184,.25);
           border-top-color:#8b5cf6;animation:spin .8s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  h1{font-size:18px;font-weight:600;margin:0;letter-spacing:.2px}
  p{margin:0;color:#94a3b8;font-size:13px}
</style></head>
<body>
  <div class="spinner"></div>
  <h1>Starting Peek…</h1>
  <p>Preparing the proxy and setup server</p>
</body></html>`)
  );
}

async function shutdownAndQuit(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  // Release the single-instance lock up front so a double-click made WHILE we
  // tear down (mitmdump/adb cleanup can take ~1s) launches a fresh instance
  // instead of being silently swallowed — the main cause of "I had to click
  // it a few times". A launch during teardown just falls back to a free web
  // port if ours isn't released yet.
  try {
    app.releaseSingleInstanceLock();
  } catch {
    /* best-effort */
  }
  // Failsafe: a hung graceful shutdown (e.g. a socket that won't drain) must
  // never keep the process — and therefore the single-instance lock — alive,
  // or the next launch silently quits and the app "won't open". Force-exit
  // after a short grace period no matter what.
  const failsafe = setTimeout(() => app.exit(0), 4000);
  failsafe.unref?.();
  try {
    await wizard?.shutdown();
  } catch {
    /* best-effort */
  }
  clearTimeout(failsafe);
  app.exit(0);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
