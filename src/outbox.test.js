// Run:  npm run test:ucp
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { sendMessage, retryMessage, confirmStored, mergeMessages, getOutbox, textTooLong, MAX_TEXT_BYTES } from "./outbox.js";

const me = { id: 1, username: "alice" };
const bob = { id: 2, username: "bob" };
const show = (history, peer = bob.id, my = me.id) => mergeMessages(history, getOutbox(), my, peer);

test("a failed message survives polling, can be retried, and is shown once", async () => {
  const sent = [];
  let answer = { status: "failed", attempts: 4 };
  globalThis.window = { ucp: { send: async (m) => (sent.push(m), answer) } };

  const sending = sendMessage({ me, recipient: bob, text: "hi", token: "t" });
  assert.equal(show([])[0].delivery_status, 0);
  await sending;
  confirmStored([]); // a poll that does not contain it
  assert.equal(show([])[0].delivery_status, 2);

  answer = { status: "acked", attempts: 1 };
  await retryMessage(sent[0].msgId, "t");
  assert.equal(sent[1].msgId, sent[0].msgId);
  assert.equal(show([])[0].delivery_status, 1);
  assert.equal(show([], 3).length, 0); // not in another conversation
  assert.equal(show([], bob.id, 9).length, 0); // not for another account

  const row = { ...getOutbox()[0], delivery_status: 1 };
  assert.equal(show([row]).length, 1);
  confirmStored([row]);
  assert.equal(show([]).length, 0); // scrolled out of the history window
});

test("lost ACKs: the server's copy turns failed into delivered", async () => {
  globalThis.window = { ucp: { send: async () => ({ status: "failed", attempts: 4 }) } };
  await sendMessage({ me, recipient: bob, text: "stored anyway", token: "t" });
  const row = { ...getOutbox().at(-1), delivery_status: 1 };
  assert.deepEqual(show([row]).map((m) => m.delivery_status), [1]);
});

test("without the desktop app, sending fails visibly", async () => {
  globalThis.window = {};
  assert.equal((await sendMessage({ me, recipient: bob, text: "x", token: "t" })).status, "error");
  assert.match(show([]).at(-1).error, /desktop app/);
});

test("length limit counts bytes and matches the UCP layer", () => {
  assert.equal(MAX_TEXT_BYTES, createRequire(import.meta.url)("../electron/ucp/message.cjs").MAX_TEXT_BYTES);
  assert.equal(textTooLong("a".repeat(1120)), false);
  assert.equal(textTooLong("a".repeat(1121)), true);
  assert.equal(textTooLong("س".repeat(561)), true);
});

test("undelivered messages survive a restart, delivered ones are not kept", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const start = (n) => import(`./outbox.js?start=${n}`); // a fresh copy, like a new app start
  const send = (box, text) => box.sendMessage({ me, recipient: bob, text, token: "t" });

  const first = await start(1);
  globalThis.window = { ucp: { send: async () => ({ status: "acked", attempts: 1 }) } };
  await send(first, "arrived");
  globalThis.window = { ucp: { send: async () => ({ status: "failed", attempts: 4 }) } };
  await send(first, "failed");
  globalThis.window = { ucp: { send: () => new Promise(() => {}) } };
  send(first, "waiting"); // the app is closed before the answer

  const second = await start(2);
  assert.deepEqual(second.getOutbox().map((m) => [m.content, m.delivery_status]), [["failed", 2], ["waiting", 2]]);
  second.confirmStored([second.getOutbox()[1]]); // the server had stored it after all
  assert.deepEqual((await start(3)).getOutbox().map((m) => m.content), ["failed"]);
  second.clearOutbox();
  assert.equal((await start(4)).getOutbox().length, 0);

  store.set("tw_outbox", "{damaged");
  assert.equal((await start(5)).getOutbox().length, 0);
  delete globalThis.localStorage;
});
