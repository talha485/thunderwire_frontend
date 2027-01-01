// Content of a chat DATA packet. Twin file: thunderwire_backend/ucp/message.py
// (the layout is documented there).
const { MAX_PAYLOAD } = require("./packet.cjs");

const CHAT_TYPES = { u: 0, g: 1 }; // person, group
const TEXT = 0;
const FILE = 1;
const PREFIX_SIZE = 38; // token 16, chat type 1, chat id 4, kind 1, reply 16
const ENCRYPTION_OVERHEAD = 16; // reserved for the AES-GCM tag
const MAX_TEXT_BYTES = MAX_PAYLOAD - ENCRYPTION_OVERHEAD - PREFIX_SIZE;
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function uuidBytes(uuid, problem) {
  if (typeof uuid !== "string" || !UUID_PATTERN.test(uuid)) throw new Error(problem);
  return Buffer.from(uuid.replaceAll("-", ""), "hex");
}

// chat: "u5" = person 5, "g3" = group 3.
// fileId: a file that was uploaded before; text is then not sent.
// replyTo: msg_id of another message in the same chat.
function encodeMessage({ token, chat, text, fileId, replyTo }) {
  const [, type, id] = /^([ug])(\d{1,9})$/.exec(chat) ?? [];
  if (!type) throw new Error("unknown chat");
  let body;
  if (fileId) {
    body = uuidBytes(fileId, "bad file id");
  } else {
    if (typeof text !== "string") throw new Error("message must be text");
    body = Buffer.from(text, "utf8");
  }
  if (body.length > MAX_TEXT_BYTES) throw new Error(`message is too long (max ${MAX_TEXT_BYTES} bytes)`);
  const prefix = Buffer.alloc(PREFIX_SIZE);
  uuidBytes(token, "not signed in").copy(prefix);
  prefix[16] = CHAT_TYPES[type];
  prefix.writeUInt32BE(Number(id), 17);
  prefix[21] = fileId ? FILE : TEXT;
  if (replyTo) uuidBytes(replyTo, "bad reply id").copy(prefix, 22);
  return Buffer.concat([prefix, body]);
}

module.exports = { MAX_TEXT_BYTES, encodeMessage };
