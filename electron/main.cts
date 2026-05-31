// Electron main entry point.
//
// What this does:
//   1. Enforces a single-instance lock so launching the .exe twice just
//      focuses the existing window instead of starting a second proxy.
//   2. Bootstraps a user-data directory with a default config on first
//      launch (similar to `analytics-test init`, but minimal).
//   3. Dynamically imports the compiled ESM setup wizard from dist/ and
//      boots it in server-only mode (no auto-proxy, no terminal UI).
//   4. Opens a BrowserWindow pointed at the local setup server's home
//      page, which the user can use just like the CLI's web wizard.
//   5. On quit, gracefully shuts the wizard down so mitmproxy and adb
//      proxy state are cleaned up.

import { app, BrowserWindow, Menu, ipcMain, shell, Tray } from "electron";
import { join, resolve } from "node:path";
import { appendFileSync, mkdirSync } from "node:fs";
import { bootstrapUserDir } from "./config-bootstrap.cjs";
import { loadWizardModules, type WizardHandle } from "./server-host.cjs";
import { buildAppMenu } from "./menu.cjs";
import { buildTray } from "./tray.cjs";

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
let tray: Tray | null = null;
let wizard: WizardHandle | null = null;
let shuttingDown = false;
let bootstrapPaths: ReturnType<typeof bootstrapUserDir> | null = null;

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void boot();
  });

  app.on("window-all-closed", () => {
    // On macOS users typically expect apps to stay alive without windows.
    // Everywhere else, hide to tray if the tray exists; otherwise quit.
    if (process.platform !== "darwin" && !tray) {
      void shutdownAndQuit();
    }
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

  // Resolve the mitmproxy capture script. In dev it lives next to the
  // compiled wizard (dist/proxy/capture-script.py). When packaged it's
  // copied via extraResources to <resourcesPath>/capture-script.py so it
  // can be read from disk by the external mitmdump process.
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
    setupUrl = "about:blank";
    const message = (err as Error).message;
    logToFile(`wizard boot FAILED: ${(err as Error).stack ?? message}`);
    // Fall back to a friendly inline error page when the wizard fails to
    // boot. Most likely cause: webPort (9080) already in use, or another
    // copy of analytics-test still running.
    setupUrl =
      "data:text/html;charset=utf-8," +
      encodeURIComponent(`<!DOCTYPE html><meta charset="utf-8" />
<title>analytics-test — failed to start</title>
<style>body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;margin:40px;color:#111}
pre{background:#fee2e2;color:#7f1d1d;padding:12px;border-radius:6px;white-space:pre-wrap}</style>
<h1>analytics-test could not start the setup server</h1>
<pre>${escapeHtml(message)}</pre>
<p>Most likely the configured setup port (9080) is in use. Edit
<code>${escapeHtml(bootstrapPaths.configPath)}</code> and change <code>setup.webPort</code>.
Then quit and relaunch the app.</p>`);
  }

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    show: false,
    backgroundColor: "#030712",
    title: "Analytics Test",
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

  await mainWindow.loadURL(setupUrl);

  const resourcesDir = app.isPackaged
    ? process.resourcesPath
    : resolve(__dirname, "..", "electron", "resources");
  tray = buildTray(() => mainWindow, shutdownAndQuit, resourcesDir);
}

async function shutdownAndQuit(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await wizard?.shutdown();
  } catch {
    /* best-effort */
  }
  try {
    tray?.destroy();
  } catch {
    /* best-effort */
  }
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
