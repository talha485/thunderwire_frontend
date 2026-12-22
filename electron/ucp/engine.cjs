// UCP client engine. Twin file: thunderwire_backend/ucp/engine.py
//
// send() transmits a DATA packet and waits for the server's ACK. Without an
// answer in `timeoutMs` the same bytes go out again, at most `maxRetries`
// times; after that the result is "failed".
//
// Events (for the live statistics screen): "packet" with
// { name: sent | resent | dropped | acked | rejected | failed | invalid, ... }

const dgram = require("node:dgram");
const dns = require("node:dns/promises");
const { randomBytes, randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { build, parse, PacketType, PacketError } = require("./packet.cjs");
const { LossSimulator } = require("./loss.cjs");

class UCPClient extends EventEmitter {
  #socket = null;
  #server = null; // { address, port }, address is always an IP
  #pending = new Map(); // msgId -> { datagram, attempt, timer, startedAt, resolve }
  #nextPacketNumber = 0n;

  constructor({ timeoutMs = 2000, maxRetries = 3, loss = new LossSimulator() } = {}) {
    super();
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.loss = loss; // drops packets in both directions
    this.connectionId = randomBytes(8).readBigUInt64BE();
  }

  async start(host, port) {
    if (this.#socket) throw new Error("UCP client is already started");
    const { address } = await dns.lookup(host, { family: 4 });
    const socket = dgram.createSocket("udp4");
    await new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, () => {
        socket.off("error", reject);
        resolve();
      });
    });
    // Network errors count as lost packets: the retry timer deals with them.
    socket.on("error", (err) => this.#emit("invalid", { reason: err.message }));
    socket.on("message", (datagram, from) => this.#receive(datagram, from));
    this.#server = { address, port };
    this.#socket = socket;
  }

  close() {
    for (const msgId of [...this.#pending.keys()]) this.#finish(msgId, "failed", { error: "closed" });
    this.#socket?.close();
    this.#socket = null;
  }

  // Resolves to { status: "acked" | "failed" | "rejected", msgId, attempts, elapsedMs, errorCode?, error? }
  async send(payload, msgId = randomUUID()) {
    if (!this.#socket) throw new Error("UCP client is not started");
    msgId = msgId.toLowerCase(); // replies carry it in lower case
    if (this.#pending.has(msgId)) throw new Error(`message ${msgId} is already being sent`);
    // Built once: a retransmission must be the identical bytes.
    const datagram = build({
      type: PacketType.DATA, msgId, payload,
      connectionId: this.connectionId, packetNumber: this.#nextPacketNumber++,
    });
    return new Promise((resolve) => {
      this.#pending.set(msgId, { datagram, attempt: 0, timer: null, startedAt: performance.now(), resolve });
      this.#transmit(msgId);
    });
  }

  #transmit(msgId) {
    const entry = this.#pending.get(msgId);
    if (entry.attempt > this.maxRetries) return this.#finish(msgId, "failed");
    entry.attempt++;
    entry.timer = setTimeout(() => this.#transmit(msgId), this.timeoutMs);
    this.#emit(entry.attempt === 1 ? "sent" : "resent", { msgId, attempt: entry.attempt });
    if (this.loss.shouldDrop()) return this.#emit("dropped", { msgId, direction: "out" });
    this.#socket.send(entry.datagram, this.#server.port, this.#server.address, (err) => {
      if (err) this.#emit("invalid", { reason: err.message });
    });
  }

  #receive(datagram, from) {
    if (from.address !== this.#server.address || from.port !== this.#server.port) return;
    let packet;
    try {
      packet = parse(datagram);
    } catch (err) {
      if (!(err instanceof PacketError)) throw err;
      return this.#emit("invalid", { reason: err.message });
    }
    if (this.loss.shouldDrop()) return this.#emit("dropped", { msgId: packet.msgId, direction: "in" });
    if (packet.flags) return this.#emit("invalid", { reason: "encryption is not supported yet" });
    if (packet.connectionId !== this.connectionId || !this.#pending.has(packet.msgId)) return;

    if (packet.type === PacketType.ACK) {
      this.#finish(packet.msgId, "acked");
    } else if (packet.type === PacketType.ERROR) {
      this.#finish(packet.msgId, "rejected", {
        errorCode: packet.payload[0], error: packet.payload.toString("utf8", 1),
      });
    }
  }

  #finish(msgId, status, extra = {}) {
    const entry = this.#pending.get(msgId);
    clearTimeout(entry.timer);
    this.#pending.delete(msgId);
    this.#emit(status, { msgId, attempt: entry.attempt });
    entry.resolve({
      status, msgId, attempts: entry.attempt, elapsedMs: performance.now() - entry.startedAt, ...extra,
    });
  }

  #emit(name, info) {
    this.emit("packet", { name, ...info });
  }
}

module.exports = { UCPClient };
