import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("aideDesktop", {
  openProject: () => ipcRenderer.invoke("aide:open-project"),
  newProject: (template: string) => ipcRenderer.invoke("aide:new-project", template),
});
