// uploads.js - files on their way to the server, one after the other.
//
// First a file goes to the server over HTTPS, then a UCP message announces it.
// It lives outside the pages, so an upload goes on while Settings is open. A
// file that could not be sent is kept until the user tries again or drops it.
import { useSyncExternalStore } from "react";
import { getToken, uploadFile } from "./api.js";
import { fileProblem } from "./files.js";
import { sendMessage } from "./outbox.js";
import { refresh } from "./store.js";

const empty = { sending: "", failed: [], problem: "" }; // failed: [{ me, chat, file, replyTo }]
let state = empty;
let queue = [];
let run = 0; // changes when the user signs out
let working = false;
const listeners = new Set();

function set(change) {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}
export const getUploads = () => state;
export const useUploads = () => useSyncExternalStore((listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
}, getUploads);

export function sendFiles({ me, chat, files, replyTo = null }) {
  const problems = files.map(fileProblem);
  set({ problem: problems.filter(Boolean).join(" ") });
  queue.push(...files.filter((_, i) => !problems[i]).map((file) => ({ me, chat, file, replyTo })));
  return work();
}

export function retryUploads() {
  queue.push(...state.failed);
  set({ failed: [], problem: "" });
  return work();
}
export const dropUploads = () => set({ failed: [], problem: "" });

export function clearUploads() {
  run++;
  queue = [];
  working = false;
  set(empty);
}

async function work() {
  if (working) return;
  working = true;
  const mine = run;
  while (queue.length) {
    const item = queue.shift();
    const { me, chat, file, replyTo } = item;
    set({ sending: file.name });
    try {
      const attachment = await uploadFile(chat, file.name, new Uint8Array(await file.arrayBuffer()));
      if (mine !== run) return;
      sendMessage({ me, chat, attachment, replyTo, token: getToken() })
        .then((result) => result.errorCode === 2 && refresh()); // finds out that the session is over
    } catch (err) {
      if (mine !== run) return;
      set({ failed: [...state.failed, item], problem: err.message });
      if (!getToken()) refresh();
    }
  }
  working = false;
  set({ sending: "" });
}
