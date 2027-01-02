// packets.js - what UCP is doing right now, for the live packet screen.
//
// The UCP client reports every packet (electron/ucp/engine.cjs). This file only
// counts and lists them; it never changes what is sent.
import { useSyncExternalStore } from "react";

const KEEP = 40; // newest entries on the screen

export const nothing = {
  sent: 0, resent: 0, lost: 0, confirmed: 0, failed: 0,
  confirmMs: 0, // all confirmation times together, for the average
  entries: [], // newest first: { key, msgId, type, startedAt, status, steps: [{ text, kind, ms }] }
};

const finished = (entry) => entry.status !== "waiting";

// One packet event -> the next state. Pure, so it is easy to test.
export function addPacket(state, { name, type, msgId, attempt, direction }, now) {
  if (!msgId) return state; // a damaged or foreign packet, which UCP ignored
  let { entries } = state;

  const open = (entryType) => {
    const key = (entries[0]?.key ?? 0) + 1;
    entries = [{ key, msgId, type: entryType, startedAt: now, status: "waiting", steps: [] }, ...entries].slice(0, KEEP);
  };
  const addStep = (match, kind, text, status) => {
    const entry = entries.find((e) => !finished(e) && match(e));
    if (!entry) return;
    const next = { ...entry, status: status ?? entry.status, steps: [...entry.steps, { kind, text, ms: now - entry.startedAt }] };
    entries = entries.map((e) => (e === entry ? next : e));
  };
  const mine = (e) => e.msgId === msgId;
  const hello = (e) => e.type === "HELLO";

  if (name === "sent") {
    // The first DATA packet leaves only after the server has answered our HELLO.
    if (type === "DATA") addStep(hello, "good", "WELCOME received, keys agreed", "confirmed");
    open(type);
    addStep(mine, "normal", `${type} sent`);
    return { ...state, entries, sent: state.sent + 1 };
  }
  if (name === "resent") {
    addStep(mine, "again", `no answer, sent again (${attempt - 1} of 3)`);
    return { ...state, entries, sent: state.sent + 1, resent: state.resent + 1 };
  }
  if (name === "dropped") {
    addStep(mine, "bad", direction === "in" ? "answer lost on the way back" : "packet lost on the way");
    return { ...state, entries, lost: state.lost + 1 };
  }
  if (name === "acked") {
    const entry = entries.find((e) => !finished(e) && mine(e));
    addStep(mine, "good", "ACK received, stored by the server", "confirmed");
    return { ...state, entries, confirmed: state.confirmed + 1, confirmMs: state.confirmMs + (entry ? now - entry.startedAt : 0) };
  }
  if (name === "failed" || name === "rejected") {
    if (!entries.some((e) => !finished(e) && mine(e))) { // it never left: there is no connection
      addStep(hello, "bad", "no answer from the server", "failed");
      open("DATA");
    }
    addStep(mine, "bad", name === "failed" ? "no answer, gave up for now" : "refused by the server", "failed");
    return { ...state, entries, failed: state.failed + 1 };
  }
  return state;
}

let state = nothing;
const listeners = new Set();
function set(next) {
  state = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const usePackets = () => useSyncExternalStore(subscribe, () => state);
export const clearPackets = () => set(nothing);

globalThis.window?.ucp?.onPacket?.((event) => set(addPacket(state, event, Date.now())));
