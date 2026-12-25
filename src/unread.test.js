// Run:  npm run test:ucp
import test from "node:test";
import assert from "node:assert/strict";
import { unreadFrom, newestId, sortByActivity } from "./unread.js";

const [me, bob, carol, dave] = [1, 2, 3, 4].map((id) => ({ id }));
const inbox = [
  { id: 10, sender: bob, recipient: me },
  { id: 11, sender: me, recipient: bob },
  { id: 12, sender: carol, recipient: me },
  { id: 13, sender: bob, recipient: me },
];
const ids = (seen) => unreadFrom(inbox, seen, me.id).map((m) => m.id);

test("only newer messages from others are unread, per person", () => {
  assert.deepEqual(ids({ all: 0 }), [10, 12, 13]);
  assert.deepEqual(ids({ all: 10 }), [12, 13]);
  assert.deepEqual(ids({ all: 0, 2: 13 }), [12]);
  assert.deepEqual(ids({ all: newestId(inbox) }), []);
  assert.equal(newestId([]), 0);
});

test("people with the newest messages come first", () => {
  assert.deepEqual(sortByActivity([dave, carol, bob], inbox).map((u) => u.id), [2, 3, 4]);
});
