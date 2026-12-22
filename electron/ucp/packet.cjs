// UCP packet format, version 1. Twin file: thunderwire_backend/ucp/packet.py
// (the header layout is documented there). Both must produce identical bytes;
// packet_vectors.json is shared by the two test suites to prove it.
//
// connectionId and packetNumber are BigInt: they are 64-bit, and a normal
// JavaScript number is only exact up to 2^53.

const MAGIC = 0x5543; // "UC"
const VERSION = 1;
const FLAG_ENCRYPTED = 0x01;
const KNOWN_FLAGS = FLAG_ENCRYPTED;
const HEADER_SIZE = 44;
const CRC_OFFSET = 40;
const MAX_DATAGRAM = 1200;
const MAX_PAYLOAD = MAX_DATAGRAM - HEADER_SIZE;
const MAX_U64 = 2n ** 64n - 1n;

const PacketType = Object.freeze({ HELLO: 1, WELCOME: 2, DATA: 3, ACK: 4, ERROR: 5 });
const TYPE_VALUES = new Set(Object.values(PacketType));
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

class PacketError extends Error {}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

// CRC32 of a datagram, treating its crc32 field as zero.
function crc32(datagram) {
  let crc = 0xffffffff;
  for (let i = 0; i < datagram.length; i++) {
    const byte = i >= CRC_OFFSET && i < HEADER_SIZE ? 0 : datagram[i];
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function checkU64(value, name) {
  if (typeof value !== "bigint" || value < 0n || value > MAX_U64) {
    throw new PacketError(`${name} out of range`);
  }
}

function build({ type, msgId, payload = Buffer.alloc(0), connectionId = 0n, packetNumber = 0n, flags = 0 }) {
  if (!TYPE_VALUES.has(type)) throw new PacketError("unknown packet type");
  if (!Number.isInteger(flags) || flags & ~KNOWN_FLAGS) throw new PacketError("unknown flags");
  if (typeof msgId !== "string" || !UUID_PATTERN.test(msgId)) throw new PacketError("invalid msgId");
  if (!(payload instanceof Uint8Array)) throw new PacketError("payload must be bytes");
  checkU64(connectionId, "connectionId");
  checkU64(packetNumber, "packetNumber");
  if (payload.length > MAX_PAYLOAD) {
    throw new PacketError(`payload too large (max ${MAX_PAYLOAD} bytes)`);
  }

  const out = Buffer.alloc(HEADER_SIZE + payload.length);
  out.writeUInt16BE(MAGIC, 0);
  out[2] = VERSION;
  out[3] = type;
  out[4] = flags;
  out.writeBigUInt64BE(connectionId, 6);
  out.writeBigUInt64BE(packetNumber, 14);
  out.write(msgId.replaceAll("-", ""), 22, "hex");
  out.writeUInt16BE(payload.length, 38);
  out.set(payload, HEADER_SIZE);
  out.writeUInt32BE(crc32(out), CRC_OFFSET);
  return out;
}

// Returns the packet, or throws PacketError. `datagram` is a Buffer.
function parse(datagram) {
  if (datagram.length < HEADER_SIZE || datagram.length > MAX_DATAGRAM) {
    throw new PacketError("bad datagram size");
  }
  if (datagram.readUInt16BE(0) !== MAGIC) throw new PacketError("not a UCP packet");
  if (datagram[2] !== VERSION) throw new PacketError("unsupported version");
  if (datagram.readUInt16BE(38) !== datagram.length - HEADER_SIZE) {
    throw new PacketError("payload length mismatch");
  }
  if (datagram.readUInt32BE(CRC_OFFSET) !== crc32(datagram)) throw new PacketError("checksum mismatch");
  if (datagram[4] & ~KNOWN_FLAGS || datagram[5] !== 0) throw new PacketError("unknown flags");
  if (!TYPE_VALUES.has(datagram[3])) throw new PacketError("unknown packet type");

  return {
    type: datagram[3],
    flags: datagram[4],
    connectionId: datagram.readBigUInt64BE(6),
    packetNumber: datagram.readBigUInt64BE(14),
    msgId: datagram.toString("hex", 22, 38).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"),
    payload: Buffer.from(datagram.subarray(HEADER_SIZE)), // copy, so callers own it
  };
}

module.exports = {
  FLAG_ENCRYPTED, HEADER_SIZE, CRC_OFFSET, MAX_DATAGRAM, MAX_PAYLOAD,
  PacketType, PacketError, build, parse, crc32,
};
