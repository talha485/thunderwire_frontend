// UCP client engine. Twin file: thunderwire_backend/ucp/engine.py
// (retry, reconnect and encryption rules are documented there).
//
// Events:
//   "packet"      { name, ... } for live statistics; name is sent | resent |
//                 dropped | acked | rejected | failed | invalid
//   "server-key"  the server's permanent key, when it is trusted for the first time

const dgram = require("node:dgram");
const dns = require("node:dns/promises");
const { randomBytes, randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { build, parse, PacketType, PacketError, FLAG_ENCRYPTED } = require("./packet.cjs");
const { ClientHandshake, MAX_PLAINTEXT } = require("./crypto.cjs");
const { LossSimulator } = require("./loss.cjs");

const UNKNOWN_CONNECTION = 4;
const MAX_CONNECTS_PER_MESSAGE = 3;

class ServerIdentityError extends Error {}

class UCPClient extends EventEmitter {
  #socket = null;
  #server = null; // { address, port }, address is always an IP
  #sending = new Set(); // msgIds
  #waiting = new Map(); // msgId -> { datagram, type, session, attempt, timer, resolve }
  #session = null; // { connectionId, handshake, channel, ready: Promise }
  #nextPacketNumber = 1n;

  constructor({ timeoutMs = 500, maxRetries = 3, loss = new LossSimulator(), trustedKey = null } = {}) {
    super();
    this.timeoutMs = timeoutMs; // first wait, doubled for every retry
    this.maxRetries = maxRetries;
    this.loss = loss; // drops packets in both directions
    this.trustedKey = trustedKey; // Buffer; null = trust the first server key seen
  }

  get connected() {
    return Boolean(this.#session?.channel);
  }

  // Trust whatever key the server shows next, e.g. after it was reinstalled.
  forgetServerKey() {
    this.trustedKey = null;
    this.#session = null;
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
    this.#socket?.close();
    this.#socket = null;
    this.#session = null;
    for (const msgId of [...this.#waiting.keys()]) this.#answer(msgId, null);
  }

  // Resolves to { status: "acked" | "failed" | "rejected", msgId, attempts, elapsedMs, errorCode?, error? }
  async send(payload, msgId = randomUUID()) {
    if (!this.#socket) throw new Error("UCP client is not started");
    if (payload.length > MAX_PLAINTEXT) throw new PacketError(`payload too large (max ${MAX_PLAINTEXT} bytes)`);
    msgId = msgId.toLowerCase(); // replies carry it in lower case
    if (this.#sending.has(msgId)) throw new Error(`message ${msgId} is already being sent`);
    this.#sending.add(msgId);
    const startedAt = performance.now();
    let attempts = 0;
    const result = (status, extra) => {
      this.#emit(status, { msgId, attempt: attempts });
      return { status, msgId, attempts, elapsedMs: performance.now() - startedAt, ...extra };
    };

    try {
      for (let i = 0; i < MAX_CONNECTS_PER_MESSAGE && this.#socket; i++) {
        const session = (this.#session ??= this.#connect());
        const connected = await session.ready; // shared by all waiting messages
        if (connected.error) return result("rejected", { error: connected.error.message });
        if (!session.channel) {
          attempts += connected.attempts;
          return result("failed");
        }
        const datagram = session.channel.seal(this.#packet(PacketType.DATA, msgId, payload, session.connectionId));
        const { reply, attempts: tries } =
          await this.#exchange("DATA", datagram, msgId, session);
        attempts += tries;
        if (!reply) {
          // Maybe the server cannot read our keys any more: make new ones next time.
          if (this.#session === session) this.#session = null;
          return result("failed");
        }
        if (reply.type === PacketType.ACK) return result("acked");
        if (reply.payload[0] !== UNKNOWN_CONNECTION) {
          return result("rejected", { errorCode: reply.payload[0], error: reply.payload.toString("utf8", 1) });
        }
        // The server restarted and lost our keys. Connect again, once for all.
        if (this.#session === session) this.#session = null;
      }
      return result("failed");
    } finally {
      this.#sending.delete(msgId);
    }
  }

  #connect() {
    const connectionId = randomBytes(8).readBigUInt64BE();
    const session = { connectionId, handshake: new ClientHandshake(connectionId), channel: null, serverKey: null };
    session.ready = this.#handshake(session).then((outcome) => {
      // Not connected: let the next message try again.
      if (!session.channel && this.#session === session) this.#session = null;
      return outcome;
    });
    return session;
  }

  async #handshake(session) {
    const msgId = randomUUID();
    const hello = build(this.#packet(PacketType.HELLO, msgId, session.handshake.hello, session.connectionId));
    const { attempts } = await this.#exchange("HELLO", hello, msgId, session);
    if (!session.channel) return { attempts };
    if (!this.trustedKey) {
      this.trustedKey = session.serverKey;
      this.emit("server-key", session.serverKey);
    } else if (!this.trustedKey.equals(session.serverKey)) {
      session.channel = null;
      return { attempts, error: new ServerIdentityError("the server identity has changed") };
    }
    return { attempts };
  }

  #packet(type, msgId, payload, connectionId) {
    return { type, msgId, payload, connectionId, packetNumber: this.#nextPacketNumber++ };
  }

  // Sends until answered. Resolves to { reply: packet | null, attempts }.
  // The datagram is never rebuilt: sending different bytes with the same
  // packet number would break AES-GCM.
  #exchange(type, datagram, msgId, session) {
    return new Promise((resolve) => {
      this.#waiting.set(msgId, { type, datagram, session, attempt: 0, timer: null, resolve });
      this.#transmit(msgId);
    });
  }

  #transmit(msgId) {
    const entry = this.#waiting.get(msgId);
    if (!this.#socket || entry.attempt > this.maxRetries) return this.#answer(msgId, null);
    entry.attempt++;
    entry.timer = setTimeout(() => this.#transmit(msgId), this.timeoutMs * 2 ** (entry.attempt - 1));
    this.#emit(entry.attempt === 1 ? "sent" : "resent", { type: entry.type, msgId, attempt: entry.attempt });
    if (this.loss.shouldDrop()) return this.#emit("dropped", { msgId, direction: "out" });
    this.#socket.send(entry.datagram, this.#server.port, this.#server.address, (err) => {
      if (err) this.#emit("invalid", { reason: err.message });
    });
  }

  #answer(msgId, reply) {
    const entry = this.#waiting.get(msgId);
    clearTimeout(entry.timer);
    this.#waiting.delete(msgId);
    entry.resolve({ reply, attempts: entry.attempt });
  }

  #receive(datagram, from) {
    if (from.address !== this.#server.address || from.port !== this.#server.port) return;
    try {
      const packet = parse(datagram);
      if (this.loss.shouldDrop()) return this.#emit("dropped", { msgId: packet.msgId, direction: "in" });
      // Use the waiting message's own session, not the current one: after a
      // reconnect, answers for messages sent on the old one are still arriving.
      const entry = this.#waiting.get(packet.msgId);
      if (packet.connectionId !== entry?.session.connectionId) return;
      const { session } = entry;

      if (packet.type === PacketType.WELCOME && entry.type === "HELLO") {
        Object.assign(session, session.handshake.finish(packet.payload));
        this.#answer(packet.msgId, packet);
      } else if ((packet.type === PacketType.ACK || packet.type === PacketType.ERROR) && entry.type === "DATA") {
        const plainUnknown = packet.type === PacketType.ERROR && packet.payload.length === 1 &&
          packet.payload[0] === UNKNOWN_CONNECTION;
        if (packet.flags & FLAG_ENCRYPTED) this.#answer(packet.msgId, session.channel.open(packet, datagram));
        else if (plainUnknown) this.#answer(packet.msgId, packet);
        else throw new PacketError("answer is not encrypted");
      }
    } catch (err) {
      if (!(err instanceof PacketError)) throw err;
      this.#emit("invalid", { reason: err.message });
    }
  }

  #emit(name, info) {
    this.emit("packet", { name, ...info });
  }
}

module.exports = { UCPClient };
