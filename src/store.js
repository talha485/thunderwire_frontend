// store.js - what the signed-in app knows: people, groups and loaded messages.
//
// It lives outside the pages, so it keeps working while Settings is open. New
// things arrive as live events (electron/live.cjs). They are only a shortcut:
// after every (re)connect, and every few seconds while there is no live
// connection, everything is fetched again.
import { useSyncExternalStore } from "react";
import { getCurrentUser, getHistory, getOverview, getToken, markRead, onSessionOver } from "./api.js";
import { confirmStored, discardMessage } from "./outbox.js";

const POLL_MS = 30_000;
const POLL_OFFLINE_MS = 3_000;
const TYPING_MS = 5_000;
const PAGE = 50; // how many messages the server sends at once

const empty = {
  me: null, // { id, username, status, photo }
  users: [],
  groups: [],
  loaded: false, // false until the first overview has arrived
  live: false,
  error: "",
  active: null, // the open chat, "u5" or "g3"
  chats: {}, // chat -> { messages, hasOlder }, messages sorted by id
  typing: {}, // chat -> { username: time of the last key }
  jump: null, // { chat, id }: scroll to this message
};

let state = empty;
const listeners = new Set();
const signalListeners = new Set(); // call.js
let stopAll = null;

function set(change) {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getState = () => state;
export const useStore = () => useSyncExternalStore(subscribe, getState);
export function onSignal(listener) {
  signalListeners.add(listener);
  return () => signalListeners.delete(listener);
}

// ---- small helpers, also used by the screens -------------------------------

// The chat a message belongs to, as seen by user myId.
export function chatOf(message, myId) {
  if (message.group) return `g${message.group}`;
  return `u${message.sender.id === myId ? message.recipient.id : message.sender.id}`;
}

// { key, name, user } or { key, name, group }; null if it is not there (any more).
export function findChat({ users, groups }, key) {
  if (!key) return null;
  const id = Number(key.slice(1));
  if (key[0] === "g") {
    const group = groups.find((g) => g.id === id && g.joined);
    return group ? { key, group, name: group.name } : null;
  }
  const user = users.find((u) => u.id === id);
  return user ? { key, user, name: user.username } : null;
}

export const byActivity = (a, b) => b.last_id - a.last_id;

// Adds or replaces messages and keeps the list sorted.
export function addMessages(list, added) {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of added) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

// ---- loading ----------------------------------------------------------------

async function guarded(load) {
  const token = getToken();
  try {
    return await load();
  } catch (err) {
    if (!getToken()) onSignedOut(); // the session is over, maybe noticed by another request
    else if (getToken() === token) set({ error: err.message });
    return undefined;
  }
}

let onSignedOut = () => {};

// Several reasons to refresh at the same moment cause one request, and one more
// afterwards if something changed meanwhile.
let refreshing = null;
let again = false;
export function refresh() {
  if (refreshing) {
    again = true;
    return refreshing;
  }
  const run = stopAll;
  refreshing = guarded(async () => {
    const overview = await getOverview();
    if (run !== stopAll) return;
    // What was just read here may still be unread in this answer.
    const read = (kind) => (x) => (x.unread && x.last_id <= (reading[`${kind}${x.id}`] ?? 0) ? { ...x, unread: 0 } : x);
    // "Seen" only grows: an event may have been faster than this answer.
    const seenBefore = new Map(state.users.map((u) => [u.id, u.seen]));
    const users = overview.users.map(read("u")).map((u) => ({ ...u, seen: Math.max(u.seen, seenBefore.get(u.id) ?? 0) }));
    set({ ...overview, users, groups: overview.groups.map(read("g")), loaded: true, error: "" });
    if (!state.active) return;
    const open = findChat(state, state.active);
    if (!open) set({ active: null }); // left the group
    else if ((open.user ?? open.group).last_id > newestId(state.active)) loadNewest(state.active); // an event was missed
  }).finally(() => {
    refreshing = null;
    if (again) {
      again = false;
      if (stopAll) refresh();
    }
  });
  return refreshing;
}

const newestId = (chat) => state.chats[chat]?.messages.at(-1)?.id ?? 0;

// Replies contain a copy of the message they answer; it changes with the original.
export function updateQuotes(list, changed) {
  const byId = new Map(changed.map((m) => [m.id, m]));
  return list.map((m) => {
    const original = m.reply_to && byId.get(m.reply_to.id);
    return original ? { ...m, reply_to: { ...m.reply_to, content: original.content, deleted_at: original.deleted_at } } : m;
  });
}

function putMessages(chat, messages, hasOlder) {
  const old = state.chats[chat];
  set({
    chats: {
      ...state.chats,
      [chat]: { messages: updateQuotes(addMessages(old?.messages ?? [], messages), messages), hasOlder: hasOlder ?? old?.hasOlder ?? false },
    },
  });
  confirmStored(messages);
}

async function loadNewest(chat) {
  const run = stopAll;
  const newest = newestId(chat); // now, because live messages may be added while we wait
  const messages = await guarded(() => getHistory(chat));
  if (!messages || run !== stopAll) return;
  const old = state.chats[chat];
  const full = messages.length === PAGE;
  if (!old || (full && messages[0].id > newest)) {
    // First time, or so much is new that there would be a hole in the middle.
    const live = old?.messages.filter((m) => m.id > newest) ?? [];
    set({ chats: { ...state.chats, [chat]: { messages: live, hasOlder: full } } });
  }
  putMessages(chat, messages);
  readActive();
}

let loadingOlder = false;
export async function loadOlder(chat) {
  const old = state.chats[chat];
  if (loadingOlder || !old?.hasOlder) return;
  loadingOlder = true;
  const oldest = old.messages[0].id;
  const messages = await guarded(() => getHistory(chat, { before: oldest }));
  loadingOlder = false;
  // Not if the list was replaced meanwhile; then this page does not fit to it.
  if (messages && state.chats[chat]?.messages[0]?.id === oldest) putMessages(chat, messages, messages.length === PAGE);
}

// ---- the open chat -----------------------------------------------------------

export function openChat(chat) {
  if (state.active !== chat) set({ active: chat, error: "", jump: null });
  if (chat) loadNewest(chat);
}

export async function openMessage(chat, id) {
  openChat(chat);
  const loaded = () => state.chats[chat]?.messages.some((m) => m.id === id);
  if (!loaded()) {
    // Everything from there on, and one page before it, so there is no hole.
    const messages = await guarded(() => getHistory(chat, { since: id }));
    if (!messages) return;
    putMessages(chat, messages, true);
    await loadOlder(chat);
  }
  if (loaded() && state.active === chat) set({ jump: { chat, id } });
}
export const jumpDone = () => set({ jump: null });

// The open chat counts as read while it is on the screen and the window is in
// front. In Settings it stays open, but nobody sees it.
let chatVisible = true;
export function setChatVisible(visible) {
  chatVisible = visible;
  readActive();
}
const looking = () => chatVisible && document.hasFocus();

const reading = {}; // chat -> id that the server was told
function readActive() {
  const chat = state.active;
  if (!chat || !looking()) return;
  const newest = state.chats[chat]?.messages.at(-1)?.id ?? 0;
  if (!newest || reading[chat] === newest) return;
  reading[chat] = newest;
  change(chat, { unread: 0 });
  markRead(chat, newest).catch(() => delete reading[chat]); // tried again the next time
}

// Changes one person or group in the sidebar.
function change(chat, fields) {
  const list = chat[0] === "g" ? "groups" : "users";
  const id = Number(chat.slice(1));
  set({ [list]: state[list].map((x) => (x.id === id ? { ...x, ...(typeof fields === "function" ? fields(x) : fields) } : x)) });
}

// ---- live events -------------------------------------------------------------

const quiet = (message) => message.is_call && !message.content.startsWith("Missed");

function notify(chat, message) {
  if (looking() || message.sender.id === state.me?.id || quiet(message)) return;
  const entry = findChat(state, chat);
  const title = entry?.group ? `${message.sender.username} in ${entry.name}` : message.sender.username;
  window.desktop?.notify({ title, text: message.attachment ? `📎 ${message.content}` : message.content, chat });
}

export function handleEvent(event) {
  if (event.type === "hello") {
    // Other chats may have missed messages; they are loaded again when they are opened.
    const open = state.chats[state.active];
    set({ live: true, chats: open ? { [state.active]: open } : {} });
    refresh();
    if (state.active) loadNewest(state.active);
  } else if (event.type === "offline") {
    set({ live: false });
    if (event.status === 401) refresh(); // finds out that the session is over
  } else if (event.type === "refresh") {
    refresh();
  } else if (event.type === "message") {
    const chat = chatOf(event.message, state.me?.id ?? getCurrentUser()?.id);
    if (state.chats[chat]) {
      const { messages, hasOlder } = state.chats[chat];
      if (event.new || event.message.id >= (messages[0]?.id ?? 0)) putMessages(chat, [event.message]);
      // A changed message far above is not loaded, but it may be quoted.
      else set({ chats: { ...state.chats, [chat]: { messages: updateQuotes(messages, [event.message]), hasOlder } } });
    }
    if (event.new) {
      stoppedTyping(chat, event.message.sender.username);
      notify(chat, event.message);
      if (chat === state.active) readActive();
    }
    refresh();
  } else if (event.type === "hidden") {
    removeMessage(event.id, event.msg_id);
    refresh();
  } else if (event.type === "typing" && event.stopped) {
    stoppedTyping(event.chat, event.username);
  } else if (event.type === "typing") {
    set({ typing: { ...state.typing, [event.chat]: { ...state.typing[event.chat], [event.username]: Date.now() } } });
    setTimeout(() => set({}), TYPING_MS + 100); // shows that it is over
  } else if (event.type === "seen") {
    change(event.chat, ({ seen }) => ({ seen: Math.max(seen, event.message_id) }));
  } else if (event.type === "presence") {
    if (refreshing) again = true; // that answer may be older than this event
    change(`u${event.user_id}`, { online: event.online, ...(event.last_seen && { last_seen: event.last_seen }) });
  } else if (event.type === "signal") {
    signalListeners.forEach((listener) => listener(event));
  }
}

// "Delete for me": gone from this screen, in whichever chat it was.
export function removeMessage(id, msgId) {
  const chats = Object.entries(state.chats).map(([chat, { messages, hasOlder }]) =>
    [chat, { messages: messages.filter((m) => m.id !== id), hasOlder }]);
  set({ chats: Object.fromEntries(chats) });
  discardMessage(msgId);
}

function stoppedTyping(chat, username) {
  const { [username]: _, ...others } = state.typing[chat] ?? {};
  set({ typing: { ...state.typing, [chat]: others } });
}

export function typingNames(chat) {
  const now = Date.now();
  return Object.entries(state.typing[chat] ?? {}).filter(([, at]) => now - at < TYPING_MS).map(([name]) => name);
}

// ---- start and stop ------------------------------------------------------------

// Called after signing in. signedOut() is called when the session is over.
export function start(signedOut) {
  stop();
  onSignedOut = signedOut;
  onSessionOver(signedOut);
  let timer;
  const poll = async () => {
    await refresh();
    if (!state.live && state.active) await loadNewest(state.active);
    if (stopAll === finish) timer = setTimeout(poll, state.live ? POLL_MS : POLL_OFFLINE_MS);
  };
  const stopEvents = window.live?.onEvent((event) => stopAll === finish && handleEvent(event));
  const focus = () => readActive();
  window.addEventListener("focus", focus);
  const finish = () => {
    clearTimeout(timer);
    stopEvents?.();
    window.live?.stop();
    window.removeEventListener("focus", focus);
  };
  stopAll = finish;
  window.live?.start(getToken());
  poll();
}

export function stop() {
  stopAll?.();
  stopAll = null;
  onSessionOver(() => {});
  for (const chat of Object.keys(reading)) delete reading[chat];
  set(empty);
}
