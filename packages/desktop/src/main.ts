import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type http from "node:http";

/**
 * One project per window, like a traditional IDE: with no project open a welcome window is shown,
 * and opening another project opens another window (or focuses the one that already has it).
 */
interface Win {
  win: BrowserWindow;
  server: http.Server | null;
  dir: string | null; // null = welcome window
}
const windows = new Map<number, Win>();

function resolveIconPath(): string {
  const candidates = [
    path.join(process.resourcesPath, "aide-icon.png"),
    path.resolve(__dirname, "../../../assets/aide-icon.png"),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

/** The bundled sample project, copied to a writable place the first time (the install folder may be read-only). */
function sampleDir(): string | null {
  const devExample = path.resolve(__dirname, "../../../examples/insurance-claims-agent");
  if (fs.existsSync(path.join(devExample, "aide.yaml"))) return devExample;
  const writable = path.join(app.getPath("userData"), "examples", "insurance-claims-agent");
  const bundled = path.join(process.resourcesPath, "examples", "insurance-claims-agent");
  if (!fs.existsSync(path.join(writable, "aide.yaml")) && fs.existsSync(bundled)) {
    fs.cpSync(bundled, writable, { recursive: true });
  }
  return fs.existsSync(path.join(writable, "aide.yaml")) ? writable : null;
}

const recentFile = () => path.join(app.getPath("userData"), "recent.json");
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
type StartupMode = "welcome" | "last";
function readSettings(): { startupMode: StartupMode } {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), "utf8")) as { startupMode?: string };
    return { startupMode: raw.startupMode === "last" ? "last" : "welcome" };
  } catch {
    return { startupMode: "welcome" };
  }
}
function saveSettings(next: { startupMode: StartupMode }): void {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2), "utf8");
}
function readRecent(): string[] {
  try {
    const list = JSON.parse(fs.readFileSync(recentFile(), "utf8")) as string[];
    return list.filter((d) => typeof d === "string" && fs.existsSync(path.join(d, "aide.yaml")));
  } catch {
    return [];
  }
}
function remember(dir: string): void {
  const list = [dir, ...readRecent().filter((d) => d !== dir)].slice(0, 10);
  fs.mkdirSync(path.dirname(recentFile()), { recursive: true });
  fs.writeFileSync(recentFile(), JSON.stringify(list), "utf8");
}

async function loadStudioModule(): Promise<{
  startStudioServer: (opts: { projectDir: string; port?: number; host?: string }) => Promise<{ server: http.Server; url: string }>;
}> {
  const vendorEntry = path.resolve(__dirname, "../vendor/node_modules/@aide-ide/studio/dist/server.js");
  if (fs.existsSync(vendorEntry)) return import(pathToFileURL(vendorEntry).href);
  return import(pathToFileURL(path.resolve(__dirname, "../../studio/dist/server.js")).href);
}

async function loadCoreModule(): Promise<{
  createProject: (dir: string, options: { template?: string }) => unknown;
  TEMPLATES: Array<{ id: string; name: string; description: string }>;
}> {
  const vendorEntry = path.resolve(__dirname, "../vendor/node_modules/@aide-ide/core/dist/index.js");
  const entry = fs.existsSync(vendorEntry) ? vendorEntry : path.resolve(__dirname, "../../core/dist/index.js");
  return import(pathToFileURL(entry).href);
}

function newWindow(title: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 720,
    minHeight: 480,
    title,
    icon: resolveIconPath(),
    backgroundColor: "#0c0e14",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const entry: Win = { win, server: null, dir: null };
  windows.set(win.id, entry);
  win.on("closed", () => {
    entry.server?.close();
    windows.delete(win.id);
  });
  return win;
}

function showWelcome(): void {
  const existing = [...windows.values()].find((w) => w.dir === null);
  if (existing) {
    existing.win.focus();
    return;
  }
  const win = newWindow("AIDE");
  void win.loadFile(path.resolve(__dirname, "../welcome/welcome.html"));
}

/** Opens the project in `from` when that is the welcome window, otherwise in a new window. Never replaces another project. */
async function openProject(dir: string, from?: BrowserWindow | null): Promise<void> {
  const resolved = path.resolve(dir);
  const already = [...windows.values()].find((w) => w.dir === resolved);
  if (already) {
    if (already.win.isMinimized()) already.win.restore();
    already.win.focus();
    return;
  }
  const fromEntry = from ? windows.get(from.id) : undefined;
  const target = fromEntry && fromEntry.dir === null ? fromEntry.win : newWindow(`AIDE — ${path.basename(resolved)}`);
  const entry = windows.get(target.id)!;
  try {
    const studio = await loadStudioModule();
    const { server, url } = await studio.startStudioServer({ projectDir: resolved, port: 0, host: "127.0.0.1" });
    entry.server = server;
    entry.dir = resolved;
    target.setTitle(`AIDE — ${path.basename(resolved)}`);
    remember(resolved);
    buildAppMenu();
    await target.loadURL(url);
  } catch (err) {
    if (entry.dir === null && windows.size > 1) target.close();
    dialog.showErrorBox("Could not open the project", (err as Error).stack ?? String(err));
  }
}

async function chooseProject(from: BrowserWindow | null): Promise<void> {
  const res = await dialog.showOpenDialog(from ?? undefined!, {
    title: "Select AIDE Project Directory (containing aide.yaml)",
    properties: ["openDirectory"],
  });
  const chosen = res.filePaths[0];
  if (res.canceled || !chosen) return;
  if (!fs.existsSync(path.join(chosen, "aide.yaml"))) {
    await dialog.showMessageBox(from ?? undefined!, {
      type: "warning",
      title: "No aide.yaml found",
      message: `The folder "${chosen}" does not contain an aide.yaml manifest.`,
      detail: 'Pick a folder that has an aide.yaml, or create a new project from the welcome window.',
    });
    return;
  }
  await openProject(chosen, from);
}

/** The folder is always picked in a native dialog, never taken from page content. */
async function newProject(template: string, from: BrowserWindow | null): Promise<void> {
  const res = await dialog.showOpenDialog(from ?? undefined!, {
    title: "Choose or create an empty folder for the new project",
    properties: ["openDirectory", "createDirectory"],
  });
  const dir = res.filePaths[0];
  if (res.canceled || !dir) return;
  try {
    const core = await loadCoreModule();
    core.createProject(dir, { template });
    await openProject(dir, from);
  } catch (err) {
    dialog.showErrorBox("Could not create the project", (err as Error).message);
  }
}

function focusedWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow();
}

function buildAppMenu(): void {
  const recent = readRecent();
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        { label: "New Window (Welcome)", accelerator: "CmdOrCtrl+Shift+N", click: () => showWelcome() },
        { label: "Open Project…", accelerator: "CmdOrCtrl+O", click: () => void chooseProject(focusedWindow()) },
        {
          label: "Open Recent",
          submenu: recent.length
            ? recent.map((d) => ({ label: d, click: () => void openProject(d, focusedWindow()) }))
            : [{ label: "No recent projects", enabled: false }],
        },
        { label: "Open Sample Project", click: () => { const d = sampleDir(); if (d) void openProject(d, focusedWindow()); } },
        { type: "separator" },
        {
          label: "On Startup",
          submenu: [
            {
              label: "Show Welcome Window",
              type: "radio",
              checked: readSettings().startupMode === "welcome",
              click: () => { saveSettings({ startupMode: "welcome" }); buildAppMenu(); },
            },
            {
              label: "Reopen Last Project",
              type: "radio",
              checked: readSettings().startupMode === "last",
              click: () => { saveSettings({ startupMode: "last" }); buildAppMenu(); },
            },
          ],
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
      label: "Git",
      submenu: ["Changes and history", "Commit…", "Create branch…", "Switch branch…", "Fetch", "Pull", "Push"].map(label => ({
        label,
        click: () => {
          const win = focusedWindow();
          if (win && windows.get(win.id)?.dir) win.webContents.send("aide:git-menu", label);
        },
      })),
    },
    {
      label: "Help",
      submenu: [
        {
          label: "About AIDE Community Edition",
          click: () => {
            const win = focusedWindow();
            const dir = win ? windows.get(win.id)?.dir : null;
            void dialog.showMessageBox(win ?? undefined!, {
              type: "info",
              title: "About AIDE",
              message: "AIDE — Artificial Intelligent Development Environment",
              detail: `Community Edition v${app.getVersion()}\nDaath.ai · Roan Brasil Monteiro · 2026/2027\nActive project: ${dir ?? "none"}\nhttps://github.com/roanbrasil/aide`,
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const senderWindow = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);

app.whenReady().then(async () => {
  buildAppMenu();
  ipcMain.handle("aide:open-project", (e) => chooseProject(senderWindow(e)));
  ipcMain.handle("aide:new-project", (e, template: string) => newProject(String(template), senderWindow(e)));
  ipcMain.handle("aide:open-sample", (e) => {
    const d = sampleDir();
    return d ? openProject(d, senderWindow(e)) : undefined;
  });
  ipcMain.handle("aide:open-recent", (e, dir: string) => {
    // Only folders that were opened before can be reopened from the page.
    return readRecent().includes(String(dir)) ? openProject(String(dir), senderWindow(e)) : undefined;
  });
  ipcMain.handle("aide:recent", () => readRecent());
  ipcMain.handle("aide:templates", async () => (await loadCoreModule()).TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description })));

  // `aide /path/to/project` opens that project; otherwise honor user's On Startup preference.
  const argPath = process.argv.slice(1).find((a) => !a.startsWith("-") && fs.existsSync(a) && fs.statSync(a).isDirectory());
  try {
    if (argPath && fs.existsSync(path.join(argPath, "aide.yaml"))) {
      await openProject(argPath, null);
    } else if (readSettings().startupMode === "last" && readRecent().length > 0) {
      await openProject(readRecent()[0], null);
    } else {
      showWelcome();
    }
  } catch (err) {
    // Without this a startup failure leaves a running process with no window.
    dialog.showErrorBox("AIDE failed to start", (err as Error).stack ?? String(err));
    app.exit(1);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) showWelcome();
});
