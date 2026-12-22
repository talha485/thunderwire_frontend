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
