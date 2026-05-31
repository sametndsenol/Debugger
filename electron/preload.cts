// Minimal preload bridge. The renderer is just the existing setup HTML
// served by the local Node http server — it already does everything via
// fetch() to /api/*. We only expose a tiny shell-info API so the home
// page can label "Desktop" mode if it wants to.

import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("analyticsTest", {
  async getShellInfo(): Promise<{ version: string; userDataDir: string; configPath: string }> {
    return ipcRenderer.invoke("shell:getInfo");
  },
  async openExternal(url: string): Promise<void> {
    await ipcRenderer.invoke("shell:openExternal", url);
  }
});
