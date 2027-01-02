// Runs before the page and gives it a small, fixed set of functions.
// The page never gets access to Node or to the sockets themselves.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  request: (request) => ipcRenderer.invoke("api:request", request),
});

// Returns a function that stops listening.
const listen = (channel) => (callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("live", {
  start: (token) => ipcRenderer.invoke("live:start", token),
  stop: () => ipcRenderer.invoke("live:stop"),
  onEvent: listen("live:event"),
});

contextBridge.exposeInMainWorld("desktop", {
  notify: (message) => ipcRenderer.invoke("desktop:notify", message),
  saveFile: (file) => ipcRenderer.invoke("desktop:save-file", file), // { name, bytes }, asks where
  openFile: (file) => ipcRenderer.invoke("desktop:open-file", file), // { id, name, bytes }
  onOpenChat: listen("desktop:open-chat"), // the chat whose notification was clicked
  screens: () => ipcRenderer.invoke("desktop:screens"),
  chooseScreen: (id) => ipcRenderer.invoke("desktop:choose-screen", id),
});

contextBridge.exposeInMainWorld("ucp", {
  send: (message) => ipcRenderer.invoke("ucp:send", message),
  getSettings: () => ipcRenderer.invoke("server:settings"),
  setHost: (host) => ipcRenderer.invoke("server:set-host", host),
  setLossRate: (rate) => ipcRenderer.invoke("ucp:set-loss-rate", rate),
  onPacket: listen("ucp:packet"), // what the protocol does, for the live packet screen
  forgetServer: () => ipcRenderer.invoke("server:forget"),
});
