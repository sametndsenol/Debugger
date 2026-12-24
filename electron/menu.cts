import { app, Menu, shell, BrowserWindow, type MenuItemConstructorOptions } from "electron";

export function buildAppMenu(getMainWindow: () => BrowserWindow | null, userDataDir: string): Menu {
  const isMac = process.platform === "darwin";

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" }
            ]
          }
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: "File",
      submenu: [
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            const w = getMainWindow();
            if (w) w.reload();
          }
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" }
      ]
    },
    // Without this role Cmd+C/V/X/A do not work in text fields on macOS.
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" }
      ]
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Open user data folder",
          click: () => {
            void shell.openPath(userDataDir);
          }
        },
        {
          label: "Project on GitHub",
          click: () => {
            void shell.openExternal("https://github.com/sametndsenol/Debugger");
          }
        },
        {
          label: "Buy Me a Coffee ☕",
          click: () => {
            void shell.openExternal("https://github.com/sponsors/sametndsenol");
          }
        },
        { type: "separator" },
        { role: "about", label: `About ${app.getName()}` }
      ]
    }
  ];

  return Menu.buildFromTemplate(template);
}
