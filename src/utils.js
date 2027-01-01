// utils.js - small display helpers shared by the chat screens.
// The backend only stores a username, so initials and avatar colour are
// derived from it here instead of being stored.

const PALETTE = ["#f97316", "#22c55e", "#8b5cf6", "#3b82f6", "#eab308", "#ef4444", "#14b8a6"];

// "ali_hassan" -> "AL", "sara" -> "SA"
export function initialsOf(username = "") {
  return username.slice(0, 2).toUpperCase() || "?";
}

// Same username always gets the same colour (simple string hash into PALETTE)
export function colorFor(username = "") {
  let hash = 0;
  for (const ch of username) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

// ISO timestamp from Django -> "9:01 AM" (today) or "Oct 11, 9:01 AM" (older)
export function formatTime(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const isToday = d.toDateString() === new Date().toDateString();
  return isToday ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

const sameDay = (a, b) => a.toDateString() === b.toDateString();

// "Today", "Yesterday" or "Monday, January 5"
export function formatDay(iso) {
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(d, new Date())) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

// "online", "last seen 9:01 AM" or "offline"
export function presenceText({ online, last_seen: lastSeen }) {
  if (online) return "online";
  return lastSeen ? `last seen ${formatTime(lastSeen)}` : "offline";
}

// 125 -> "2:05"
export const formatSeconds = (total) => `${Math.floor(total / 60)}:${String(Math.floor(total % 60)).padStart(2, "0")}`;

// "see https://x.org/a." -> [{ text: "see " }, { link: "https://x.org/a" }, { text: "." }]
export function splitLinks(text) {
  const parts = [];
  let end = 0;
  for (const { 0: found, index } of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const link = found.replace(/[.,;:!?)\]]+$/, ""); // the end of the sentence, not of the link
    if (index > end) parts.push({ text: text.slice(end, index) });
    parts.push({ link });
    end = index + link.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}
