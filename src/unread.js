// unread.js - which messages the user has not looked at yet.
//
// The server does not know what was read, so this device remembers, for every
// person, the id of the newest message that was on screen. Message ids only grow.

const storageKey = (myId) => `tw_seen_${myId}`;

// { all, [peerId]: id }. "all" counts for everybody: messages up to there were
// already present when this account was first used on this device.
export function loadSeen(myId) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(myId)));
  } catch {
    return null;
  }
}

export function saveSeen(myId, seen) {
  localStorage.setItem(storageKey(myId), JSON.stringify(seen));
}

// For another server: there the same user ids belong to other people.
export function forgetSeen() {
  Object.keys(localStorage).filter((key) => key.startsWith("tw_seen_")).forEach((key) => localStorage.removeItem(key));
}

export const newestId = (messages) => messages.reduce((max, m) => Math.max(max, m.id), 0);

export function unreadFrom(inbox, seen, myId) {
  return inbox.filter((m) => m.sender.id !== myId && m.id > Math.max(seen.all, seen[m.sender.id] ?? 0));
}

// People with the newest messages first, the others keep their order.
export function sortByActivity(users, inbox) {
  const latest = {};
  for (const m of inbox) {
    for (const { id } of [m.sender, m.recipient]) latest[id] = Math.max(latest[id] ?? 0, m.id);
  }
  return [...users].sort((a, b) => (latest[b.id] ?? 0) - (latest[a.id] ?? 0));
}
