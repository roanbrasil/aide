import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type http from "node:http";

let mainWindow: BrowserWindow | null = null;
let studioServer: http.Server | null = null;
let currentProjectDir = "";

function resolveIconPath(): string {
  const candidates = [
    path.join(process.resourcesPath, "aide-icon.png"),
    path.resolve(__dirname, "../../../assets/aide-icon.png"),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

function resolveDefaultProjectDir(): string {
  // Allow opening a project folder via CLI arg: aide /path/to/project
  const argPath = process.argv.slice(1).find((a) => !a.startsWith("-") && fs.existsSync(a) && fs.statSync(a).isDirectory());
  if (argPath && fs.existsSync(path.join(argPath, "aide.yaml"))) {
    return path.resolve(argPath);
  }

  // Packaged app copies the reference example to ~/.local/share/aide/examples/insurance-claims-agent
  // so it is writable (even when installed in a read-only AppImage or /opt directory)
  const devExample = path.resolve(__dirname, "../../../examples/insurance-claims-agent");
  if (fs.existsSync(path.join(devExample, "aide.yaml"))) {
    return devExample;
  }

  const writableExample = path.join(app.getPath("userData"), "examples", "insurance-claims-agent");
  const bundledExample = path.join(process.resourcesPath, "examples", "insurance-claims-agent");
  if (!fs.existsSync(path.join(writableExample, "aide.yaml")) && fs.existsSync(bundledExample)) {
    fs.cpSync(bundledExample, writableExample, { recursive: true });
  }
  return writableExample;
}

async function loadStudioModule(): Promise<{
  startStudioServer: (opts: { projectDir: string; port?: number; host?: string }) => Promise<{ server: http.Server; url: string }>;
}> {
  const vendorEntry = path.resolve(__dirname, "../vendor/node_modules/@aide-ide/studio/dist/server.js");
  if (fs.existsSync(vendorEntry)) {
    return import(pathToFileURL(vendorEntry).href);
  }
  const devEntry = path.resolve(__dirname, "../../studio/dist/server.js");
  return import(pathToFileURL(devEntry).href);
}

async function loadCoreModule(): Promise<{
  createProject: (dir: string, options: { template?: string }) => unknown;
}> {
  const vendorEntry = path.resolve(__dirname, "../vendor/node_modules/@aide-ide/core/dist/index.js");
  const entry = fs.existsSync(vendorEntry) ? vendorEntry : path.resolve(__dirname, "../../core/dist/index.js");
  return import(pathToFileURL(entry).href);
}

async function openProject(projectDir: string): Promise<void> {
  if (studioServer) {
    studioServer.close();
    studioServer = null;
  }

  currentProjectDir = projectDir;
  const studio = await loadStudioModule();
  const { server, url } = await studio.startStudioServer({
    projectDir,
    port: 0, // Ephemeral free local port
    host: "127.0.0.1",
  });
  studioServer = server;

  if (!mainWindow) {
    mainWindow = new BrowserWindow({
      width: 1480,
      height: 920,
      minWidth: 720,
      minHeight: 480,
      title: `AIDE — ${path.basename(projectDir)}`,
      icon: resolveIconPath(),
      backgroundColor: "#0c0e14",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
  } else {
    mainWindow.setTitle(`AIDE — ${path.basename(projectDir)}`);
  }

  await mainWindow.loadURL(url);
}

async function chooseProject(): Promise<void> {
  if (!mainWindow) return;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Select AIDE Project Directory (containing aide.yaml)",
    properties: ["openDirectory"],
  });
  const chosen = res.filePaths[0];
  if (res.canceled || !chosen) return;
  if (!fs.existsSync(path.join(chosen, "aide.yaml"))) {
    await dialog.showMessageBox(mainWindow, {
      type: "warning",
      title: "No aide.yaml found",
      message: `The folder "${chosen}" does not contain an aide.yaml manifest.`,
      detail: 'Run "aide init" in that directory first, or select an existing AIDE project.',
    });
    return;
  }
  await openProject(chosen);
}

/** The folder is always picked in a native dialog, never taken from page content. */
async function newProject(template: string): Promise<void> {
  if (!mainWindow) return;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Choose or create an empty folder for the new project",
    properties: ["openDirectory", "createDirectory"],
  });
  const dir = res.filePaths[0];
  if (res.canceled || !dir) return;
  try {
    const core = await loadCoreModule();
    core.createProject(dir, { template });
    await openProject(dir);
  } catch (err) {
    dialog.showErrorBox("Could not create the project", (err as Error).message);
  }
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        {
          label: "Open AIDE Project Folder…",
          accelerator: "CmdOrCtrl+O",
          click: () => void chooseProject(),
        },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "About AIDE Community Edition",
          click: () => {
            if (!mainWindow) return;
            void dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "About AIDE",
              message: "AIDE — Artificial Intelligent Development Environment",
              detail: `Community Edition v${app.getVersion()}\nDaath.ai · Roan Brasil Monteiro · 2026/2027\nActive project: ${currentProjectDir}\nhttps://github.com/roanbrasil/aide`,
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(async () => {
  buildAppMenu();
  ipcMain.handle("aide:open-project", () => chooseProject());
  ipcMain.handle("aide:new-project", (_event, template: string) => newProject(template));
  try {
    await openProject(resolveDefaultProjectDir());
  } catch (err) {
    // Without this a startup failure leaves a running process with no window.
    dialog.showErrorBox("AIDE failed to start", (err as Error).stack ?? String(err));
    app.exit(1);
  }
});

app.on("window-all-closed", () => {
  if (studioServer) {
    studioServer.close();
    studioServer = null;
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});
