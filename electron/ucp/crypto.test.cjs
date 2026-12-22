const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const v = require("./crypto_vectors.json");
const { ClientHandshake, SecureChannel, derive, shared, MAX_PLAINTEXT } = require("./crypto.cjs");
const { parse, crc32, PacketType, PacketError, CRC_OFFSET, MAX_DATAGRAM } = require("./packet.cjs");

const hex = (text) => Buffer.from(text, "hex");
// PKCS8 wrapper for a raw 32-byte X25519 private key
const privateKey = (raw) => crypto.createPrivateKey({
  key: Buffer.concat([hex("302e020100300506032b656e04220420"), hex(raw)]), format: "der", type: "pkcs8",
});
const connectionId = BigInt(v.connection_id);

function connect() {
  const client = new ClientHandshake(connectionId, privateKey(v.client_private));
  const welcome = hex(v.welcome);
  const { channel, serverKey } = client.finish(welcome);
  const keys = derive(shared(privateKey(v.server_one_time_private), client.hello),
    shared(privateKey(v.server_permanent_private), client.hello),
    connectionId, client.hello, welcome.subarray(0, 32), welcome.subarray(32, 64));
  return { client, channel, serverKey, server: new SecureChannel(keys.toClient, keys.toServer) };
}

test("same handshake and packets as the Python server", () => {
  const { client, channel, serverKey, server } = connect();
  assert.equal(client.hello.toString("hex"), v.hello);
  assert.equal(serverKey.toString("hex"), v.welcome.slice(64, 128));
  for (const [name, from, to, type, payload] of [
    ["data", channel, server, PacketType.DATA, Buffer.from(v.text)],
    ["ack", server, channel, PacketType.ACK, Buffer.alloc(0)],
  ]) {
    const packet = { type, flags: 0, msgId: v.msg_id, payload, connectionId, packetNumber: BigInt(v[name].packet_number) };
    const raw = from.seal(packet);
    assert.equal(raw.toString("hex"), v[name].datagram);
    assert.deepEqual(to.open(parse(raw), raw), packet);
  }
});

test("tampering is detected even with a valid CRC", () => {
  const { channel, server } = connect();
  const raw = channel.seal({ type: PacketType.DATA, msgId: v.msg_id, payload: Buffer.from("pay 100"), connectionId, packetNumber: 1n });
  for (let offset = 6; offset < raw.length; offset++) {
    if (offset >= 38 && offset < 44) continue; // length and CRC are checked by parse()
    const changed = Buffer.from(raw);
    changed[offset] ^= 1;
    changed.writeUInt32BE(crc32(changed), CRC_OFFSET);
    assert.throws(() => server.open(parse(changed), changed), PacketError, `offset ${offset}`);
  }
});

test("bad WELCOME packets", () => {
  const { client } = connect();
  const fake = hex(v.welcome);
  fake[95] ^= 1;
  assert.throws(() => client.finish(fake), /prove/);
  assert.throws(() => client.finish(Buffer.alloc(96)), PacketError); // weak all-zero keys
  assert.throws(() => client.finish(Buffer.alloc(10)), /malformed/);
});

test("size limit", () => {
  const { channel } = connect();
  const packet = { type: PacketType.DATA, msgId: v.msg_id, connectionId, packetNumber: 1n };
  assert.equal(channel.seal({ ...packet, payload: Buffer.alloc(MAX_PLAINTEXT) }).length, MAX_DATAGRAM);
  assert.throws(() => channel.seal({ ...packet, payload: Buffer.alloc(MAX_PLAINTEXT + 1) }), /too large/);
});
