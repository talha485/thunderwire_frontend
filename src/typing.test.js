import test from "node:test";
import assert from "node:assert/strict";
import { typing, stopTyping } from "./typing.js";
import { getState, handleEvent, typingNames } from "./store.js";

test("the others hear that I type, and at once when I stop or change the chat", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const told = [];
  globalThis.localStorage = { getItem: () => "t", setItem() {} };
  globalThis.window = { api: { request: async ({ body }) => (told.push([body.chat, body.stopped]), { status: 204 }) } };
  const sent = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
    return told.splice(0);
  };
  for (let i = 0; i < 4; i++) { // one key every second
    typing("u2");
    t.mock.timers.tick(1000);
  }
  assert.deepEqual(await sent(), [["u2", false], ["u2", false]]); // not for every key
  t.mock.timers.tick(1500);
  assert.deepEqual(await sent(), [["u2", true]]); // a pause
  typing("u2");
  typing("g3");
  stopTyping();
  stopTyping();
  assert.deepEqual(await sent(), [["u2", false], ["u2", true], ["g3", false], ["g3", true]]);
  delete globalThis.localStorage;
});

test("typing is shown until the other one stops", () => {
  const event = { type: "typing", chat: "u2", username: "bob" };
  handleEvent(event);
  assert.deepEqual(typingNames("u2"), ["bob"]);
  handleEvent({ ...event, stopped: true });
  assert.deepEqual(typingNames("u2"), []);
  assert.ok(getState().typing);
});
