import { test } from "node:test";
import assert from "node:assert/strict";
import { addPacket, nothing } from "./packets.js";

const play = (events) => events.reduce((state, [at, event]) => addPacket(state, event, at), nothing);

test("a lost packet is shown as lost, sent again and confirmed", () => {
  const state = play([
    [0, { name: "sent", type: "HELLO", msgId: "h", attempt: 1 }],
    [5, { name: "sent", type: "DATA", msgId: "a", attempt: 1 }],
    [5, { name: "dropped", msgId: "a", direction: "out" }],
    [505, { name: "resent", type: "DATA", msgId: "a", attempt: 2 }],
    [525, { name: "acked", msgId: "a", attempt: 2 }],
  ]);
  const [data, hello] = state.entries;
  assert.deepEqual([state.sent, state.resent, state.lost, state.confirmed, state.failed, state.confirmMs], [3, 1, 1, 1, 0, 520]);
  assert.deepEqual(data.steps.map((s) => [s.kind, s.ms]), [["normal", 0], ["bad", 0], ["again", 500], ["good", 520]]);
  assert.deepEqual([data.status, hello.status], ["confirmed", "confirmed"]);
});

test("without a connection the message and the handshake have failed", () => {
  const state = play([
    [0, { name: "sent", type: "HELLO", msgId: "h", attempt: 1 }],
    [7500, { name: "failed", msgId: "a", attempt: 4 }],
  ]);
  assert.deepEqual(state.entries.map((e) => [e.type, e.status]), [["DATA", "failed"], ["HELLO", "failed"]]);
});

test("Retry of the same message is a new entry, and old entries are dropped", () => {
  const again = [[0, { name: "sent", type: "DATA", msgId: "a", attempt: 1 }], [1, { name: "failed", msgId: "a" }],
    [2, { name: "sent", type: "DATA", msgId: "a", attempt: 1 }], [3, { name: "acked", msgId: "a" }]];
  assert.deepEqual(play(again).entries.map((e) => e.status), ["confirmed", "failed"]);
  const many = Array.from({ length: 100 }, (_, i) => [i, { name: "sent", type: "DATA", msgId: `m${i}`, attempt: 1 }]);
  const { entries, sent } = play(many);
  assert.deepEqual([entries.length, entries[0].msgId, new Set(entries.map((e) => e.key)).size, sent], [40, "m99", 40, 100]);
  assert.equal(addPacket(nothing, { name: "invalid", reason: "x" }, 0), nothing);
});
