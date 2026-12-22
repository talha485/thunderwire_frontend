// Run:  npm run test:ucp
const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { build, parse, PacketType } = require("./packet.cjs");
const { UCPClient } = require("./engine.cjs");
const { LossSimulator } = require("./loss.cjs");

// A scripted server: `answer(packet, reply, count)` decides what to send back.
async function setup(t, answer, options = {}) {
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  const seen = [];
  socket.on("message", (raw, from) => {
    seen.push(raw);
    const packet = parse(raw);
    const reply = (change) =>
      socket.send(build({ ...packet, type: PacketType.ACK, payload: Buffer.alloc(0), ...change }), from.port, from.address);
    answer(packet, reply, seen.length);
  });
  const client = new UCPClient({ timeoutMs: 100, ...options });
  const events = [];
  client.on("packet", (e) => events.push(e.name));
  await client.start("127.0.0.1", socket.address().port);
  t.after(() => {
    client.close();
    socket.close();
  });
  return { client, seen, events };
}

test("acked on the first attempt", async (t) => {
  const { client, events } = await setup(t, (p, reply) => reply(), { timeoutMs: 2000 });
  const result = await client.send(Buffer.from("سلام 👋"));
  assert.equal(result.status, "acked");
  assert.equal(result.attempts, 1);
  assert.deepEqual(events, ["sent", "acked"]);
});

test("retransmits identical bytes until acked", async (t) => {
  const { client, seen } = await setup(t, (p, reply, n) => n === 3 && reply());
  const result = await client.send(Buffer.from("hi"));
  assert.deepEqual([result.status, result.attempts], ["acked", 3]);
  assert.ok(seen.every((raw) => raw.equals(seen[0])));
});

test("fails after three retries, then the same message can be sent again", async (t) => {
  const { client, seen } = await setup(t, (p, reply, n) => n > 4 && reply());
  const msgId = randomUUID().toUpperCase();
  const failed = await client.send(Buffer.from("hi"), msgId);
  assert.deepEqual([failed.status, failed.attempts, seen.length], ["failed", 4, 4]);
  assert.ok(failed.elapsedMs >= 380, `gave up after ${failed.elapsedMs} ms`);
  assert.equal((await client.send(Buffer.from("hi"), msgId)).status, "acked");
});

test("rejected immediately with the server's reason", async (t) => {
  const { client } = await setup(t, (p, reply) =>
    reply({ type: PacketType.ERROR, payload: Buffer.from("\x01no such user") }), { timeoutMs: 2000 });
  const result = await client.send(Buffer.from("hi"));
  assert.deepEqual([result.status, result.attempts, result.errorCode, result.error],
    ["rejected", 1, 1, "no such user"]);
});

test("ignores replies for another message or connection", async (t) => {
  const { client } = await setup(t, (p, reply) => {
    reply({ msgId: randomUUID() });
    reply({ connectionId: p.connectionId ^ 1n });
  });
  assert.equal((await client.send(Buffer.from("hi"))).status, "failed");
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
  const { client } = await setup(t, () => {});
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
