// Content of a chat DATA packet. Twin file: thunderwire_backend/ucp/message.py
// (the layout is documented there).
const { MAX_PAYLOAD } = require("./packet.cjs");

const PREFIX_SIZE = 20; // 16-byte session token + 4-byte recipient id
const ENCRYPTION_OVERHEAD = 16; // reserved for the AES-GCM tag
const MAX_TEXT_BYTES = MAX_PAYLOAD - ENCRYPTION_OVERHEAD - PREFIX_SIZE;
const TOKEN_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function encodeMessage({ token, recipientId, text }) {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) throw new Error("not signed in");
  if (typeof text !== "string") throw new Error("message must be text");
  const body = Buffer.from(text, "utf8");
  if (body.length > MAX_TEXT_BYTES) throw new Error(`message is too long (max ${MAX_TEXT_BYTES} bytes)`);
  const prefix = Buffer.alloc(PREFIX_SIZE);
  prefix.write(token.replaceAll("-", ""), 0, "hex");
  prefix.writeUInt32BE(recipientId, 16);
  return Buffer.concat([prefix, body]);
}

module.exports = { MAX_TEXT_BYTES, encodeMessage };
