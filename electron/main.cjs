// main.cjs - Electron "main process". This is plain Node: it creates the
// desktop window and talks to the server (HTTPS and UCP). The React app itself
// runs inside that window exactly like it does in a browser tab.
//
// .cjs because package.json has "type": "module" and this file uses require().

const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Notification, session, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("path");
const { ServerConnection } = require("./server-connection.cjs");
const { openReceivedFile, safeName, writeReceivedFile } = require("./save-file.cjs");

const DEV_URL = "http://127.0.0.1:5173"; // must match vite.config.js server.host/port

// --instance=A  ->  "A".
const option = (name) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

const instance = option("instance") || "A";
// The installed app shows the finished pages from dist/. During development they
// come from Vite, unless the app is started with --built.
const useBuiltPages = app.isPackaged || process.argv.includes("--built");

// Windows shows notifications only for a known app id; same as in package.json.
app.setAppUserModelId("com.thunderwire.app");

// userData is where Chromium keeps localStorage, cookies, cache. Each
// instance gets its own folder, so A's token never collides with B's.
// Must be set BEFORE app is ready.
app.setPath("userData", path.join(app.getPath("appData"), `thunderwire-${instance}`));

// Calls go directly between two computers of the same network. Chromium would hide
// their addresses behind ".local" names, which many networks cannot look up.
app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required"); // the ringtone

// ---- server connection ------------------------------------------------------
// preload.cjs exposes only the functions below to the page.
const server = new ServerConnection(app.getPath("userData"), {
  host: option("host"),
  ucpPort: Number(option("ucp-port") || 9000), // must match run_ucp_server --port
  apiPort: Number(option("api-port") || 8443), // must match run_https_server --port
  onLive: (event) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("live:event", event);
  },
  onPacket: (event) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("ucp:packet", event);
  },
});

ipcMain.handle("api:request", (_event, request) => server.api.request(request));
ipcMain.handle("live:start", (_event, token) => server.live.start(token));
ipcMain.handle("live:stop", () => server.live.stop());
ipcMain.handle("ucp:send", (_event, message) => server.send(message));
ipcMain.handle("server:settings", () => server.settings());
ipcMain.handle("server:set-host", (_event, host) => {
  try {
    server.setHost(host);
    return { settings: server.settings() };
  } catch (err) {
    return { error: err.message };
  }
});
ipcMain.handle("server:forget", () => {
  server.forget();
  return server.settings();
});
ipcMain.handle("ucp:set-loss-rate", (_event, rate) => {
  server.setLossRate(rate);
  return server.settings();
});

ipcMain.handle("desktop:save-file", async (event, { name, bytes }) => {
  const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    defaultPath: path.join(app.getPath("downloads"), safeName(name)),
  });
  if (canceled) return { saved: false };
  try {
    await writeReceivedFile(filePath, bytes);
    return { saved: true };
  } catch (err) {
    return { error: `Cannot save the file: ${err.message}` };
  }
});

const openedFiles = path.join(app.getPath("userData"), "opened-files");
ipcMain.handle("desktop:open-file", async (_event, file) => {
  try {
    return { error: await openReceivedFile(openedFiles, file, (copy) => shell.openPath(copy)) };
  } catch (err) {
    return { error: `Cannot open the file: ${err.message}` };
  }
});

// ---- new messages while the window is in the background -----------------------
const shown = new Set(); // keeps notifications alive, otherwise clicks get lost

// chat: opened when the notification is clicked. urgent: a call, so show the window too.
ipcMain.handle("desktop:notify", (event, { title, text, chat, urgent }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  win.flashFrame(true); // the taskbar button, until the window is opened
  if (urgent) {
    if (win.isMinimized()) win.restore();
    win.moveTop();
  }
  const notification = new Notification({ title: `${title} - ThunderWire`, body: text.slice(0, 150) });
  shown.add(notification);
  notification.on("close", () => shown.delete(notification));
  notification.on("click", () => {
    shown.delete(notification);
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    win.webContents.send("desktop:open-chat", chat);
  });
  notification.show();
});

// ---- calls: camera, microphone and screen -------------------------------------
let chosenScreen = null; // picked in our own list, see ScreenPicker.jsx

ipcMain.handle("desktop:screens", async () => {
  const sources = await desktopCapturer.getSources({
    types: ["screen", "window"], thumbnailSize: { width: 320, height: 180 },
  });
  return sources.map(({ id, name, thumbnail }) => ({ id, name, picture: thumbnail.toDataURL() }));
});
ipcMain.handle("desktop:choose-screen", (_event, id) => {
  chosenScreen = id;
});

function setUpPermissions() {
  session.defaultSession.setPermissionRequestHandler((_page, permission, answer) =>
    answer(["media", "fullscreen", "clipboard-sanitized-write"].includes(permission)));
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, answer) => {
    const sources = chosenScreen ? await desktopCapturer.getSources({ types: ["screen", "window"] }) : [];
    const source = sources.find(({ id }) => id === chosenScreen);
    chosenScreen = null; // every sharing needs a new choice
    if (source) answer({ video: source });
    else answer(null); // refuses
  });
}

// Links in messages open in the normal browser, never inside the app.
function keepOutside(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    title: app.isPackaged && !option("instance") ? "ThunderWire" : `ThunderWire - instance ${instance}`,
    backgroundColor: "#0f1117", // matches --bg-main so there is no white flash
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true, // renderer cannot touch Node (safe default)
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  keepOutside(win);
  win.on("focus", () => win.flashFrame(false));

  // Keep our own title; otherwise the page's <title> overwrites it.
  win.on("page-title-updated", (e) => e.preventDefault());

  if (useBuiltPages) {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
    return;
  }
  // If Vite is not up yet, retry until it is instead of showing a blank page.
  const load = () =>
    win.loadURL(DEV_URL).catch(() => {
      console.log(`[${instance}] ${DEV_URL} not reachable, retrying... (is "npm run dev" running?)`);
      setTimeout(load, 1500);
    });
  load();
}

// Two copies with the same data folder would share one sign-in, so a second start
// only brings the open window to the front. Instances A and B have their own folders.
if (app.requestSingleInstanceLock()) {
  app.whenReady().then(() => {
    setUpPermissions();
    fs.rm(openedFiles, { recursive: true, force: true }).catch(() => {}); // copies from the last time
    createWindow();
  });
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
} else {
  app.quit();
}

// On Windows/Linux the app exits when the last window closes.
app.on("window-all-closed", () => {
  // A moment later, so that "I hung up" still reaches the other person.
  if (process.platform !== "darwin") setTimeout(() => app.quit(), 700);
});
