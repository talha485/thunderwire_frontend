// Runs before the page and gives it a small, fixed set of UCP functions.
// The page never gets access to Node or to the socket itself.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ucp", {
  send: (message) => ipcRenderer.invoke("ucp:send", message),
  getSettings: () => ipcRenderer.invoke("ucp:settings"),
  setLossRate: (rate) => ipcRenderer.invoke("ucp:set-loss-rate", rate),
  forgetServer: () => ipcRenderer.invoke("ucp:forget-server"),
});
