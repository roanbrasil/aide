import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("aideDesktop", {
  onGitMenu: (handle: (action: string) => void) => {
    ipcRenderer.on("aide:git-menu", (_event, action: string) => handle(action));
  },
  openProject: () => ipcRenderer.invoke("aide:open-project"),
  newProject: (template: string) => ipcRenderer.invoke("aide:new-project", template),
  openSample: () => ipcRenderer.invoke("aide:open-sample"),
  openRecent: (dir: string) => ipcRenderer.invoke("aide:open-recent", dir),
  recent: () => ipcRenderer.invoke("aide:recent"),
  templates: () => ipcRenderer.invoke("aide:templates"),
});
