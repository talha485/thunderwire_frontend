// Run:  npm run test:ucp
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
  removeItem: (key) => store.delete(key),
};
const { getOverview, login, logout, getToken } = await import("./api.js");
const answerWith = (request) => (globalThis.window = { api: { request } });

test("a late 401 for an old token does not sign out the new session", async () => {
  store.set("tw_token", "old");
  let answer;
  answerWith(() => new Promise((resolve) => (answer = resolve)));
  const pending = getOverview();
  store.set("tw_token", "new");
  answer({ status: 401, data: { detail: "invalid token" } });
  await assert.rejects(pending, /invalid token/);
  assert.equal(getToken(), "new");
});

test("a 401 for the current token signs out", async () => {
  store.set("tw_token", "old");
  answerWith(async () => ({ status: 401, data: { detail: "token expired" } }));
  await assert.rejects(getOverview(), /token expired/);
  assert.equal(getToken(), null);
});

test("signing out clears the token even without a server", async () => {
  store.set("tw_token", "t");
  answerWith(async () => ({ error: "Cannot reach the server" }));
  await assert.rejects(logout(), /Cannot reach/);
  assert.equal(getToken(), null);
});

test("signing in sends no old token and stores the new one", async () => {
  store.set("tw_token", "old");
  let sent;
  answerWith(async (request) => ((sent = request), { status: 200, data: { token: "new", user: { id: 1, username: "a" } } }));
  await login("a", "pw");
  assert.equal(sent.token, null);
  assert.equal(getToken(), "new");
});
