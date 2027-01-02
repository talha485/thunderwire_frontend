// Run:  npm run test:ucp
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { sendMessage, retryMessage, discardMessage, confirmStored, mergeMessages, getOutbox, textTooLong, MAX_TEXT_BYTES } from "./outbox.js";

const me = { id: 1, username: "alice" };
const show = (history, chat = "u2", my = me.id) => mergeMessages(history, getOutbox(), my, chat);

test("a failed message survives polling, can be retried, and is shown once", async () => {
  const sent = [];
  let answer = { status: "failed", attempts: 4 };
  globalThis.window = { ucp: { send: async (m) => (sent.push(m), answer) } };

  const sending = sendMessage({ me, chat: "u2", text: "hi", token: "t" });
  assert.equal(show([])[0].delivery_status, 0);
  await sending;
  confirmStored([]); // a poll that does not contain it
  assert.equal(show([])[0].delivery_status, 2);

  answer = { status: "acked", attempts: 1 };
  await retryMessage(sent[0].msgId, "t");
  assert.equal(sent[1].msgId, sent[0].msgId);
  assert.equal(show([])[0].delivery_status, 1);
  assert.equal(show([], "g2").length, 0); // not in another conversation
  assert.equal(show([], "u2", 9).length, 0); // not for another account

  const row = { ...getOutbox()[0], delivery_status: 1 };
  assert.equal(show([row]).length, 1);
  confirmStored([row]);
  assert.equal(show([]).length, 0); // scrolled out of the history window
});

test("lost ACKs: the server's copy turns failed into delivered", async () => {
  globalThis.window = { ucp: { send: async () => ({ status: "failed", attempts: 4 }) } };
  await sendMessage({ me, chat: "u2", text: "stored anyway", token: "t" });
  const row = { ...getOutbox().at(-1), delivery_status: 1 };
  assert.deepEqual(show([row]).map((m) => m.delivery_status), [1]);
});

test("a file message keeps its file for the retry", async () => {
  const sent = [];
  globalThis.window = { ucp: { send: async (m) => (sent.push(m), { status: "failed", attempts: 4 }) } };
  const attachment = { id: "f1", name: "a.png", size: 3 };
  await sendMessage({ me, chat: "u2", attachment, token: "t" });
  await retryMessage(sent[0].msgId, "t");
  assert.deepEqual(sent.map((m) => [m.fileId, m.text]), [["f1", "a.png"], ["f1", "a.png"]]);
  assert.deepEqual(getOutbox().at(-1).attachment, attachment);
  discardMessage(sent[0].msgId);
  assert.equal(getOutbox().some((m) => m.attachment), false);
});

test("without the desktop app, sending fails visibly", async () => {
  globalThis.window = {};
  assert.equal((await sendMessage({ me, chat: "u2", text: "x", token: "t" })).status, "error");
  assert.match(show([]).at(-1).error, /desktop app/);
});

test("length limit counts bytes and matches the UCP layer", () => {
  assert.equal(MAX_TEXT_BYTES, createRequire(import.meta.url)("../electron/ucp/message.cjs").MAX_TEXT_BYTES);
  assert.equal(textTooLong("a".repeat(1102)), false);
  assert.equal(textTooLong("a".repeat(1103)), true);
  assert.equal(textTooLong("س".repeat(552)), true);
});

test("undelivered messages survive a restart, delivered ones are not kept", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const start = (n) => import(`./outbox.js?start=${n}`); // a fresh copy, like a new app start
  const send = (box, text) => box.sendMessage({ me, chat: "u2", text, token: "t" });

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

  store.set("tw_outbox", '[{"msg_id":"x","recipient":{"id":7},"delivery_status":2}]'); // from version 1.0
  assert.equal((await start(6)).getOutbox()[0].chat, "u7");

  store.set("tw_outbox", "{damaged");
  assert.equal((await start(5)).getOutbox().length, 0);
  delete globalThis.localStorage;
});

test("a message without an answer is sent again by itself, in order and only by its own account", async () => {
  const values = new Map([["tw_token", "fresh"]]);
  globalThis.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  const box = await import("./outbox.js?resend=1");
  const until = async (done) => {
    for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(done());
  };
  const sent = [];
  let answer = () => ({ status: "failed", attempts: 4 });
  globalThis.window = { ucp: { send: async (m) => (sent.push(m), answer(m)) } };
  const send = (text, user = me) => box.sendMessage({ me: user, chat: "u2", text, token: "old" });
  const status = () => box.getOutbox().map((m) => m.delivery_status);

  box.startResending(me.id, () => assert.fail("still signed in"));
  await send("one");
  await send("two");
  await send("from another account", { id: 9, username: "eve" });
  answer = ({ text }) => text === "bad" && { status: "rejected", attempts: 1, errorCode: 4, error: "no" };
  await send("bad"); // refused: never sent again by itself
  const first = sent.splice(0);

  answer = () => ({ status: "failed", attempts: 4 });
  box.connectionBack(); // still no connection: one try is enough to find out
  await until(() => sent.length === 1);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sent.splice(0).map((m) => m.text), ["one"]);

  answer = () => ({ status: "acked", attempts: 1 });
  box.connectionBack();
  await until(() => sent.length === 2);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sent.map((m) => [m.text, m.token, m.msgId]), [["one", "fresh", first[0].msgId], ["two", "fresh", first[1].msgId]]);
  assert.deepEqual(status(), [1, 1, 2, 2]);

  // The connection comes back while the last try is still waiting for its answer.
  sent.length = 0;
  let giveUp;
  answer = () => new Promise((resolve) => (giveUp = resolve));
  const sending = send("three");
  box.connectionBack();
  answer = () => ({ status: "acked", attempts: 1 });
  giveUp({ status: "failed", attempts: 4 });
  await sending;
  await until(() => status().at(-1) === 1);

  box.stopResending();
  box.connectionBack();
  box.startResending(9, () => {});
  await until(() => status()[2] === 1);
  assert.equal(sent.at(-1).text, "from another account");
  box.stopResending();
  delete globalThis.localStorage;
});
