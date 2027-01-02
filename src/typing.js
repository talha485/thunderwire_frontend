// typing.js - tells the others that I am typing, and also when I stop.
import { sendTyping } from "./api.js";

const REPEAT_MS = 3000; // shorter than TYPING_MS in store.js
const PAUSE_MS = 2500; // no key for this long means that I stopped

let chat = null; // where I am typing
let toldAt = 0;
let timer = null;
let queue = Promise.resolve(); // one after the other, so "stopped" cannot arrive first

const tell = (key, stopped) => (queue = queue.then(() => sendTyping(key, stopped)).catch(() => {})); // not important

// Called for every key.
export function typing(key) {
  if (chat !== key) stopTyping();
  chat = key;
  clearTimeout(timer);
  timer = setTimeout(stopTyping, PAUSE_MS);
  if (Date.now() - toldAt < REPEAT_MS) return;
  toldAt = Date.now();
  tell(key, false);
}

export function stopTyping() {
  if (!chat) return;
  clearTimeout(timer);
  tell(chat, true);
  chat = null;
  toldAt = 0;
}
