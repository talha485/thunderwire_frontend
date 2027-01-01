const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeMessage, MAX_TEXT_BYTES } = require("./message.cjs");

const token = "00112233-4455-6677-8899-aabbccddeeff";
const uuid = (pair) => `${pair.repeat(4)}-${pair.repeat(2)}-${pair.repeat(2)}-${pair.repeat(2)}-${pair.repeat(6)}`;

test("same bytes as ucp/tests/test_message.py", () => {
  const hex = (message) => encodeMessage({ token, ...message }).toString("hex");
  const head = "00112233445566778899aabbccddeeff";
  assert.equal(hex({ chat: "u258", text: "سلام" }), `${head}000000010200${"00".repeat(16)}d8b3d984d8a7d985`);
  assert.equal(hex({ chat: "g3", text: "a", replyTo: uuid("cd") }), `${head}010000000300${"cd".repeat(16)}61`);
  assert.equal(hex({ chat: "u258", text: "a.png", fileId: uuid("ab") }),
    `${head}000000010201${"00".repeat(16)}${"ab".repeat(16)}`);
});

test("limits", () => {
  const good = { token, chat: "u1", text: "a" };
  assert.equal(encodeMessage({ ...good, text: "a".repeat(MAX_TEXT_BYTES) }).length, 1140);
  assert.throws(() => encodeMessage({ ...good, text: "س".repeat(552) }), /too long/);
  assert.throws(() => encodeMessage({ ...good, token: null }), /not signed in/);
  assert.throws(() => encodeMessage({ ...good, fileId: "x" }), /bad file id/);
  assert.throws(() => encodeMessage({ ...good, replyTo: "x" }), /bad reply id/);
  for (const chat of ["u-1", "x1", "u", undefined]) assert.throws(() => encodeMessage({ ...good, chat }), /unknown chat/);
});
