// Runs before the page and gives it a small, fixed set of functions.
// The page never gets access to Node or to the sockets themselves.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  request: (request) => ipcRenderer.invoke("api:request", request),
});

contextBridge.exposeInMainWorld("desktop", {
  notify: (message) => ipcRenderer.invoke("desktop:notify", message),
  // Calls back with the person whose notification was clicked. Returns a stop function.
  onOpenChat: (callback) => {
    const listener = (_event, peer) => callback(peer);
    ipcRenderer.on("desktop:open-chat", listener);
    return () => ipcRenderer.removeListener("desktop:open-chat", listener);
  },
});

contextBridge.exposeInMainWorld("ucp", {
  send: (message) => ipcRenderer.invoke("ucp:send", message),
  getSettings: () => ipcRenderer.invoke("server:settings"),
  setHost: (host) => ipcRenderer.invoke("server:set-host", host),
  setLossRate: (rate) => ipcRenderer.invoke("ucp:set-loss-rate", rate),
  forgetServer: () => ipcRenderer.invoke("server:forget"),
});
