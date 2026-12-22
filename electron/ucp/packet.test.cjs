// Run:  npm run test:ucp
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const vectors = require("./packet_vectors.json");
const { build, parse, crc32, PacketType, PacketError, CRC_OFFSET, HEADER_SIZE, MAX_DATAGRAM, MAX_PAYLOAD } =
  require("./packet.cjs");

const SAMPLE = {
  type: PacketType.DATA, flags: 0, connectionId: 7n, packetNumber: 9n,
  msgId: "00112233-4455-6677-8899-aabbccddeeff", payload: Buffer.from("hello"),
};

function withValidCrc(datagram) {
  const raw = Buffer.from(datagram);
  raw.writeUInt32BE(crc32(raw), CRC_OFFSET);
  return raw;
}

for (const v of vectors) {
  test(`shared vector: ${v.name}`, () => {
    const packet = {
      type: PacketType[v.type], flags: v.flags,
      connectionId: BigInt(v.connection_id), packetNumber: BigInt(v.packet_number),
      msgId: v.msg_id, payload: Buffer.from(v.payload_hex, "hex"),
    };
    assert.equal(build(packet).toString("hex"), v.datagram_hex);
    assert.deepEqual(parse(Buffer.from(v.datagram_hex, "hex")), packet);
  });
}

test("size limits", () => {
  const biggest = build({ ...SAMPLE, payload: Buffer.alloc(MAX_PAYLOAD) });
  assert.equal(biggest.length, MAX_DATAGRAM);
  assert.equal(parse(biggest).payload.length, MAX_PAYLOAD);
  assert.throws(() => build({ ...SAMPLE, payload: Buffer.alloc(MAX_PAYLOAD + 1) }), /too large/);
  assert.throws(() => parse(Buffer.concat([biggest, Buffer.alloc(1)])), /bad datagram size/);
});

test("build rejects bad fields", () => {
  for (const change of [
    { type: 99 }, { flags: 2 }, { msgId: "nope" }, { payload: "text" },
    { connectionId: 7 }, { connectionId: -1n }, { packetNumber: 2n ** 64n },
  ]) {
    assert.throws(() => build({ ...SAMPLE, ...change }), PacketError);
  }
});

test("every truncation and single bit flip is rejected", () => {
  const raw = build(SAMPLE);
  for (let size = 0; size < raw.length; size++) {
    assert.throws(() => parse(raw.subarray(0, size)), PacketError);
  }
  for (let bit = 0; bit < raw.length * 8; bit++) {
    const damaged = Buffer.from(raw);
    damaged[bit >> 3] ^= 1 << (bit % 8);
    assert.throws(() => parse(damaged), PacketError, `bit ${bit}`);
  }
});

test("wrong header values with a valid CRC are rejected", () => {
  for (const [offset, value, reason] of [
    [0, 0, /not a UCP/], [2, 2, /version/], [3, 0, /type/], [3, 99, /type/],
    [4, 2, /flags/], [5, 1, /flags/], [39, 4, /length/],
  ]) {
    const edited = build(SAMPLE);
    edited[offset] = value;
    assert.throws(() => parse(withValidCrc(edited)), reason);
  }
});

test("random input only throws PacketError", () => {
  for (let i = 0; i < 20000; i++) {
    let raw = crypto.randomBytes(crypto.randomInt(0, 200));
    if (i % 2 && raw.length >= HEADER_SIZE) {
      raw.write("UC\x01", 0, "latin1");
      raw.writeUInt16BE(raw.length - HEADER_SIZE, 38);
      raw = withValidCrc(raw);
    }
    try {
      parse(raw);
    } catch (err) {
      if (!(err instanceof PacketError)) throw err;
    }
  }
});
