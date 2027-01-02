import { test } from "node:test";
import assert from "node:assert/strict";
import { addMessages, byActivity, chatOf, findChat, getState, handleEvent, refresh, updateQuotes } from "./store.js";
import { formatDay, formatSeconds, presenceText, splitLinks } from "./utils.js";

test("a message belongs to the other person, or to its group", () => {
  const message = { sender: { id: 1 }, recipient: { id: 2 }, group: null };
  assert.equal(chatOf(message, 1), "u2");
  assert.equal(chatOf(message, 2), "u1");
  assert.equal(chatOf({ sender: { id: 1 }, recipient: null, group: 7 }, 1), "g7");
});

test("only people and joined groups can be opened", () => {
  const known = {
    users: [{ id: 2, username: "bob" }],
    groups: [{ id: 2, name: "general", joined: true }, { id: 3, name: "other", joined: false }],
  };
  assert.equal(findChat(known, "u2").name, "bob");
  assert.equal(findChat(known, "g2").name, "general");
  assert.equal(findChat(known, "g3"), null);
  assert.equal(findChat(known, "u9"), null);
  assert.equal(findChat(known, null), null);
});

test("messages stay sorted, and a changed message replaces the old one", () => {
  const list = addMessages([{ id: 1, content: "a" }, { id: 5, content: "e" }], [{ id: 3, content: "c" }, { id: 5, content: "E" }]);
  assert.deepEqual(list.map((m) => m.content), ["a", "c", "E"]);
});

test("the chat with the newest message comes first", () => {
  assert.deepEqual([{ last_id: 1 }, { last_id: 9 }, { last_id: 0 }].sort(byActivity).map((c) => c.last_id), [9, 1, 0]);
});

test("links are found, but not other schemes or the end of a sentence", () => {
  assert.deepEqual(splitLinks("see https://x.org/a."), [{ text: "see " }, { link: "https://x.org/a" }, { text: "." }]);
  assert.deepEqual(splitLinks("javascript:alert(1)"), [{ text: "javascript:alert(1)" }]);
});

test("times are shown in words", () => {
  assert.equal(formatSeconds(125), "2:05");
  assert.equal(formatDay(new Date().toISOString()), "Today");
  assert.equal(presenceText({ online: true }), "online");
  assert.equal(presenceText({ online: false, last_seen: null }), "offline");
});

test("a reply shows that the quoted message was changed or deleted", () => {
  const list = [{ id: 2, content: "yes", reply_to: { id: 1, content: "secret", sender: { id: 1 } } }, { id: 3, reply_to: null }];
  const [reply, other] = updateQuotes(list, [{ id: 1, content: "", deleted_at: "2027-01-01" }]);
  assert.deepEqual(reply.reply_to, { id: 1, content: "", sender: { id: 1 }, deleted_at: "2027-01-01" });
  assert.equal(other, list[1]);
});

test('"Seen" is not lost when an older answer arrives after the event', async () => {
  const answers = [];
  globalThis.localStorage = { getItem: () => "t", setItem() {} };
  globalThis.window = { api: { request: () => new Promise((resolve) => answers.push(resolve)) } };
  const answer = (seen) => answers.shift()({ status: 200, data: { me: { id: 1 }, users: [{ id: 2, seen, last_id: 9, unread: 0 }], groups: [] } });
  const first = refresh();
  answer(3);
  await first;
  const second = refresh(); // asked before bob opened the chat
  handleEvent({ type: "seen", chat: "u2", message_id: 9 });
  answer(3);
  await second;
  assert.equal(getState().users[0].seen, 9);
  delete globalThis.localStorage;
});
