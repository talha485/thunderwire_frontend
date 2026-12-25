// outbox.js - messages this window has sent over UCP.
//
// A message that never reached the server exists only here, so the chat screen
// shows server history + outbox. Once a message appears in the history, the
// server's copy wins: if only the ACKs were lost, "failed" becomes delivered.
import { useSyncExternalStore } from "react";

const PENDING = 0;
const ACKED = 1;
const FAILED = 2;
// Must match MAX_TEXT_BYTES in electron/ucp/message.cjs
export const MAX_TEXT_BYTES = 1120;

// Undelivered messages are also saved, so closing the app cannot lose one silently.
const STORAGE_KEY = "tw_outbox";

let items = load(); // replaced on every change, never modified in place
const listeners = new Set();

function load() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "[]");
    // Nobody is waiting for these answers any more. If the server did store one,
    // its copy replaces this one as soon as the history arrives.
    return saved.map((m) =>
      m.delivery_status === FAILED ? m : { ...m, delivery_status: FAILED, error: "Not confirmed before the app was closed" });
  } catch {
    return [];
  }
}

function change(next) {
  items = next;
  const undelivered = items.filter((m) => !m.stored && m.delivery_status !== ACKED);
  globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(undelivered));
  listeners.forEach((listener) => listener());
}

function update(msgId, fields) {
  change(items.map((m) => (m.msg_id === msgId ? { ...m, ...fields } : m)));
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getOutbox = () => items;
// For another server: there the same user ids belong to other people.
export const clearOutbox = () => change([]);
export const useOutbox = () => useSyncExternalStore(subscribe, getOutbox);

export function textTooLong(text) {
  return new TextEncoder().encode(text).length > MAX_TEXT_BYTES;
}

export function sendMessage({ me, recipient, text, token }) {
  const message = {
    msg_id: crypto.randomUUID(),
    sender: me,
    recipient,
    content: text,
    timestamp: new Date().toISOString(),
  };
  change([...items, message]);
  return transmit(message, token);
}

// Same msg_id as before, so the server can never store it twice.
export function retryMessage(msgId, token) {
  return transmit(items.find((m) => m.msg_id === msgId), token);
}

async function transmit({ msg_id: msgId, recipient, content }, token) {
  update(msgId, { delivery_status: PENDING, error: "" });
  const result = window.ucp
    ? await window.ucp.send({ msgId, token, recipientId: recipient.id, text: content })
    : { status: "error", attempts: 0, error: "Open the desktop app to send messages" };
  update(msgId, {
    delivery_status: result.status === "acked" ? ACKED : FAILED,
    attempts: result.attempts,
    error: result.error,
  });
  return result;
}

// Remember which messages the server has, so they do not reappear at the end
// of the chat when they are too old for the history request.
export function confirmStored(history) {
  const ids = new Set(history.map((m) => m.msg_id));
  if (items.some((m) => !m.stored && ids.has(m.msg_id))) {
    change(items.map((m) => (ids.has(m.msg_id) ? { ...m, stored: true } : m)));
  }
}

export function mergeMessages(history, outbox, myId, peerId) {
  const mine = outbox.filter((m) => m.sender.id === myId && m.recipient.id === peerId);
  const attempts = new Map(mine.map((m) => [m.msg_id, m.attempts]));
  const ids = new Set(history.map((m) => m.msg_id));
  return [
    ...history.map((m) => ({ ...m, attempts: attempts.get(m.msg_id) })),
    ...mine.filter((m) => !m.stored && !ids.has(m.msg_id)),
  ];
}
