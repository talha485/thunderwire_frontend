// outbox.js - messages this window has sent over UCP.
//
// A message that never reached the server exists only here, so the chat screen
// shows server history + outbox. Once a message appears in the history, the
// server's copy wins: if only the ACKs were lost, "failed" becomes delivered.
//
// A message without an answer waits here and is sent again by itself, always with
// the same msg_id, so the server cannot store it twice. See resendWaiting().
import { useSyncExternalStore } from "react";
import { getToken } from "./api.js";

const PENDING = 0;
const ACKED = 1;
const FAILED = 2;
const UNAUTHORIZED = 2; // an error code of UCP
// Must match MAX_TEXT_BYTES in electron/ucp/message.cjs
export const MAX_TEXT_BYTES = 1102;

// Undelivered messages are also saved, so closing the app cannot lose one silently.
const STORAGE_KEY = "tw_outbox";
const FIRST_RESEND_MS = 3_000;
const RESEND_MS = 15_000; // afterwards; usually sooner, see connectionBack()

let items = load(); // replaced on every change, never modified in place
const listeners = new Set();

function load() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "[]");
    // Nobody is waiting for these answers any more. If the server did store one,
    // its copy replaces this one as soon as the history arrives.
    return saved.map((m) => ({
      ...m,
      chat: m.chat ?? `u${m.recipient.id}`, // saved by version 1.0
      ...(m.delivery_status !== FAILED && {
        delivery_status: FAILED, waiting: true, error: "Not confirmed before the app was closed",
      }),
    }));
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
export const clearOutbox = () => change([]);
export const useOutbox = () => useSyncExternalStore(subscribe, getOutbox);

export function textTooLong(text) {
  return new TextEncoder().encode(text).length > MAX_TEXT_BYTES;
}

// chat: "u5" or "g3". replyTo: the message that is answered, or null.
// attachment: an uploaded file { id, name, size }; its name is then the text.
export function sendMessage({ me, chat, text, attachment = null, replyTo = null, token }) {
  const message = {
    msg_id: crypto.randomUUID(),
    sender: me,
    chat,
    content: attachment?.name ?? text,
    attachment,
    reply_to: replyTo && { msg_id: replyTo.msg_id, sender: replyTo.sender, content: replyTo.content },
    reactions: [],
    timestamp: new Date().toISOString(),
  };
  change([...items, message]);
  return transmit(message, token);
}

// Give up on a message that was not delivered.
export const discardMessage = (msgId) => change(items.filter((m) => m.msg_id !== msgId));

// Same msg_id as before, so the server can never store it twice.
export function retryMessage(msgId, token) {
  return transmit(items.find((m) => m.msg_id === msgId), token);
}

async function transmit({ msg_id: msgId, chat, content, attachment, reply_to: replyTo }, token) {
  const startedAfter = backCount;
  update(msgId, { delivery_status: PENDING, waiting: false, error: "" });
  const result = window.ucp
    ? await window.ucp.send({ msgId, token, chat, text: content, fileId: attachment?.id, replyTo: replyTo?.msg_id })
    : { status: "error", attempts: 0, error: "Open the desktop app to send messages" };
  update(msgId, {
    delivery_status: result.status === "acked" ? ACKED : FAILED,
    attempts: result.attempts,
    error: result.error,
    // Without an answer it is sent again later, and after signing in again too.
    // What the server refused would only be refused again.
    waiting: result.status === "failed" || result.errorCode === UNAUTHORIZED,
  });
  if (result.status === "acked") resendWaiting(); // the connection works, so the others can go too
  else planResend(startedAfter !== backCount ? 0 : resending ? RESEND_MS : FIRST_RESEND_MS);
  return result;
}

// ---- sending again without a click --------------------------------------------

let account = null; // { id, onSessionOver } of the user who is signed in
let resending = false;
let timer = null;
let backCount = 0; // how often the connection came back

// Only messages of this account: the outbox stays when another user signs in.
const canResend = (m) => m.waiting && m.delivery_status === FAILED && !m.stored && m.sender.id === account?.id;

export function startResending(id, onSessionOver) {
  stopResending();
  account = { id, onSessionOver };
  planResend(0);
}

export function stopResending() {
  account = null;
  clearTimeout(timer);
  timer = null;
}

// The server can probably be reached again: do not wait for the timer.
export function connectionBack() {
  backCount++;
  resendWaiting();
}

function planResend(delay) {
  if (!items.some(canResend) || (timer && delay)) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    resendWaiting();
  }, delay);
}

// Oldest first and one at a time. The first one without an answer ends the round:
// while there is no connection, one message is enough to find out.
async function resendWaiting() {
  if (resending || !account) return;
  resending = true;
  const mine = account;
  const tried = new Set();
  let next;
  while (account === mine && (next = items.find((m) => canResend(m) && !tried.has(m.msg_id)))) {
    tried.add(next.msg_id);
    const result = await transmit(next, getToken());
    if (result.errorCode === UNAUTHORIZED && account === mine) mine.onSessionOver();
    if (result.status === "failed" || result.errorCode === UNAUTHORIZED) break;
  }
  resending = false;
  planResend(RESEND_MS);
}

// Remember which messages the server has, so they do not reappear at the end
// of the chat when they are too old for the history request.
export function confirmStored(history) {
  const ids = new Set(history.map((m) => m.msg_id));
  if (items.some((m) => !m.stored && ids.has(m.msg_id))) {
    change(items.map((m) => (ids.has(m.msg_id) ? { ...m, stored: true } : m)));
  }
}

export function mergeMessages(history, outbox, myId, chat) {
  const mine = outbox.filter((m) => m.sender.id === myId && m.chat === chat);
  const attempts = new Map(mine.map((m) => [m.msg_id, m.attempts]));
  const ids = new Set(history.map((m) => m.msg_id));
  return [
    ...history.map((m) => ({ ...m, attempts: attempts.get(m.msg_id) })),
    ...mine.filter((m) => !m.stored && !ids.has(m.msg_id)),
  ];
}
