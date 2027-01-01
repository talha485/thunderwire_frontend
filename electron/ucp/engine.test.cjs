// Run:  npm run test:ucp
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const dgram = require("node:dgram");
const { once } = require("node:events");
const { randomUUID } = crypto;
const { build, parse, PacketType } = require("./packet.cjs");
const { SecureChannel, derive, shared, rawPublicKey } = require("./crypto.cjs");
const { UCPClient } = require("./engine.cjs");
const { LossSimulator } = require("./loss.cjs");

const newKey = () => crypto.generateKeyPairSync("x25519");

// A small scripted server. `answer(packet, reply, count)` decides what to send
// back for each decrypted DATA packet; without it the server stays silent.
async function setup(t, answer, options = {}) {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  const server = { identity: newKey(), channels: new Map(), seen: [], hellos: 0, stored: [], silent: false };
  let number = 0n;
  socket.on("message", (raw, from) => {
    if (server.silent) return server.seen.push(raw);
    const send = (datagram) => socket.send(datagram, from.port, from.address);
    const packet = parse(raw);
    const { connectionId, msgId } = packet;
    if (packet.type === PacketType.HELLO) {
      server.hellos++;
      const oneTime = newKey();
      const pub = [oneTime, server.identity].map((k) => rawPublicKey(k.publicKey));
      const keys = derive(shared(oneTime.privateKey, packet.payload), shared(server.identity.privateKey, packet.payload),
        connectionId, packet.payload, ...pub);
      server.channels.set(connectionId, new SecureChannel(keys.toClient, keys.toServer));
      return send(build({ type: PacketType.WELCOME, msgId, connectionId, payload: Buffer.concat([...pub, keys.proof]) }));
    }
    server.seen.push(raw);
    const channel = server.channels.get(connectionId);
    if (!channel) return send(build({ type: PacketType.ERROR, msgId, connectionId, payload: Buffer.from([4]) }));
    const data = channel.open(packet, raw);
    server.stored.push(data.payload.toString());
    const reply = (change = {}) => {
      const { plain, ...fields } = change;
      const answerPacket = { type: PacketType.ACK, msgId, connectionId, packetNumber: ++number, payload: Buffer.alloc(0), ...fields };
      send(plain ? build(answerPacket) : channel.seal(answerPacket));
    };
    answer?.(data, reply, server.seen.length);
  });
  const client = new UCPClient({ timeoutMs: 150, ...options });
  const events = [];
  client.on("packet", (e) => events.push(e.type ? `${e.name} ${e.type}` : e.name));
  await client.start("127.0.0.1", socket.address().port);
  t.after(() => {
    client.close();
    socket.close();
  });
  return { client, server, events };
}

test("connects once, encrypts, and is acked", async (t) => {
  const { client, server, events } = await setup(t, (p, reply) => reply(), { timeoutMs: 2000 });
  let trusted;
  client.on("server-key", (key) => (trusted = key));
  const result = await client.send(Buffer.from("سلام 👋"));
  assert.deepEqual([result.status, result.attempts, client.connected], ["acked", 1, true]);
  assert.deepEqual(events, ["sent HELLO", "sent DATA", "acked"]);
  assert.deepEqual(trusted, rawPublicKey(server.identity.publicKey));
  await Promise.all(Array.from({ length: 20 }, (_, i) => client.send(Buffer.from(`m${i}`))));
  assert.equal(server.hellos, 1);
  assert.equal(server.stored[0], "سلام 👋");
  assert.ok(server.seen.every((raw) => !raw.includes(Buffer.from("سلام"))));
});

test("retransmits identical bytes until acked", async (t) => {
  const { client, server } = await setup(t, (p, reply, n) => n === 3 && reply());
  const result = await client.send(Buffer.from("hi"));
  assert.deepEqual([result.status, result.attempts], ["acked", 3]);
  assert.ok(server.seen.every((raw) => raw.equals(server.seen[0])));
});

test("silent server: HELLO is retried, then failed, then the same message works", async (t) => {
  const { client, server } = await setup(t, (p, reply) => reply());
  server.silent = true;
  const msgId = randomUUID().toUpperCase();
  const failed = await client.send(Buffer.from("hi"), msgId);
  assert.deepEqual([failed.status, failed.attempts, server.seen.length], ["failed", 4, 4]);
  const expected = 150 * (1 + 2 + 4 + 8); // the wait doubles after every retry
  assert.ok(failed.elapsedMs >= expected * 0.95 && failed.elapsedMs < expected * 1.5, `gave up after ${failed.elapsedMs} ms`);
  server.silent = false;
  assert.equal((await client.send(Buffer.from("hi"), msgId)).status, "acked");
});

test("rejected immediately with the server's reason", async (t) => {
  const { client } = await setup(t, (p, reply) =>
    reply({ type: PacketType.ERROR, payload: Buffer.from("\x01no such user") }), { timeoutMs: 2000 });
  const result = await client.send(Buffer.from("hi"));
  assert.deepEqual([result.status, result.attempts, result.errorCode, result.error],
    ["rejected", 1, 1, "no such user"]);
});

test("ignores unencrypted answers and answers to other messages", async (t) => {
  const { client } = await setup(t, (p, reply) => {
    reply({ plain: true });
    reply({ plain: true, type: PacketType.ERROR, payload: Buffer.from("\x02fake") });
    reply({ msgId: randomUUID() });
  });
  assert.equal((await client.send(Buffer.from("hi"))).status, "failed");
});

test("server restart: all messages reconnect with one new handshake", async (t) => {
  const { client, server } = await setup(t, (p, reply) => reply(), { timeoutMs: 2000 });
  await client.send(Buffer.from("before"));
  server.channels.clear();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => client.send(Buffer.from(`m${i}`))));
  assert.ok(results.every((r) => r.status === "acked"));
  assert.equal(server.hellos, 2);
});

test("a message without any answer leads to a new handshake for the next one", async (t) => {
  const { client, server } = await setup(t, (p, reply) => reply(), { timeoutMs: 40 });
  await client.send(Buffer.from("before"));
  server.silent = true;
  assert.equal((await client.send(Buffer.from("lost"))).status, "failed");
  server.silent = false;
  assert.equal((await client.send(Buffer.from("after"))).status, "acked");
  assert.equal(server.hellos, 2);
});

test("a server with a different key is refused until it is forgotten", async (t) => {
  const { client, server } = await setup(t, (p, reply) => reply(), { trustedKey: Buffer.alloc(32, 1) });
  for (let i = 0; i < 2; i++) {
    const result = await client.send(Buffer.from("secret"));
    assert.equal(result.status, "rejected");
    assert.match(result.error, /identity/);
  }
  assert.equal(server.stored.length, 0);
  client.forgetServerKey();
  assert.equal((await client.send(Buffer.from("secret"))).status, "acked");
});

test("no server listening gives failed, not a crash", async (t) => {
  const probe = dgram.createSocket("udp4");
  probe.bind(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  const client = new UCPClient({ timeoutMs: 50 });
  await client.start("127.0.0.1", port);
  t.after(() => client.close());
  assert.equal((await client.send(Buffer.from("hi"))).status, "failed");
});

test("close() ends waiting messages, duplicates and bad sizes throw", async (t) => {
  const { client } = await setup(t);
  const msgId = randomUUID();
  const waiting = client.send(Buffer.from("hi"), msgId);
  await assert.rejects(client.send(Buffer.from("hi"), msgId), /already being sent/);
  await assert.rejects(client.send(Buffer.alloc(5000)), /too large/);
  client.close();
  assert.equal((await waiting).status, "failed");
  await assert.rejects(client.send(Buffer.from("hi")), /not started/);
});

test("loss simulator", () => {
  const loss = new LossSimulator(0.2);
  let dropped = 0;
  for (let i = 0; i < 100000; i++) dropped += loss.shouldDrop();
  assert.ok(Math.abs(dropped / 100000 - 0.2) < 0.02);
  for (const bad of [-0.1, 1.1, NaN]) assert.throws(() => (loss.rate = bad), RangeError);
});
