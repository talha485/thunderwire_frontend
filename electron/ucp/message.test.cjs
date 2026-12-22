const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeMessage, MAX_TEXT_BYTES } = require("./message.cjs");

const token = "00112233-4455-6677-8899-aabbccddeeff";

test("same bytes as ucp/tests/test_message.py", () => {
  assert.equal(encodeMessage({ token, recipientId: 258, text: "سلام" }).toString("hex"),
    "00112233445566778899aabbccddeeff00000102d8b3d984d8a7d985");
});

test("limits", () => {
  assert.equal(encodeMessage({ token, recipientId: 1, text: "a".repeat(MAX_TEXT_BYTES) }).length, 1140);
  assert.throws(() => encodeMessage({ token, recipientId: 1, text: "س".repeat(561) }), /too long/);
  assert.throws(() => encodeMessage({ token: null, recipientId: 1, text: "a" }), /not signed in/);
  assert.throws(() => encodeMessage({ token, recipientId: -1, text: "a" }), RangeError);
});
