import { Tray, Menu, nativeImage, app, type BrowserWindow } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function buildTray(
  getMainWindow: () => BrowserWindow | null,
  onQuit: () => Promise<void>,
  resourcesDir: string
): Tray | null {
  // Use the resources icon if present, otherwise fall back to a tiny empty
  // image so the platform decides what to render. On Windows an empty
  // image still shows in the system tray, just without a custom glyph.
  const iconPath = join(resourcesDir, "icon.ico");
  const icon = existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();

  let tray: Tray;
  try {
    tray = new Tray(icon);
  } catch {
    // Some Linux environments error on empty tray icons. Treat as "no tray"
    // — the user still has the main window and the app menu.
    return null;
  }

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Show window",
      click: () => {
        const w = getMainWindow();
        if (w) {
          if (w.isMinimized()) w.restore();
          w.show();
          w.focus();
        }
      }
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        void onQuit().finally(() => app.quit());
      }
    }
  ]);

  tray.setToolTip(app.getName());
  tray.setContextMenu(contextMenu);
  tray.on("click", () => {
    const w = getMainWindow();
    if (w) {
      if (w.isVisible()) w.hide();
      else {
        w.show();
        w.focus();
      }
    }
  });

  return tray;
}
