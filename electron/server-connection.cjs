// Which server this app uses, and the keys it remembers for every server.
const fs = require("node:fs");
const path = require("node:path");
const { ApiClient } = require("./api-client.cjs");
const { LiveUpdates } = require("./live.cjs");
const { UCPClient } = require("./ucp/engine.cjs");
const { fingerprint } = require("./ucp/crypto.cjs");
const { encodeMessage } = require("./ucp/message.cjs");

const HOST_PATTERN = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i; // name or IPv4 address

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw err; // a damaged file must not silently mean "trust anyone"
  }
}

class ServerConnection {
  #knownFile;
  #hostFile;
  #started; // promise; the UDP socket opens on first use
  #lossRate = 0;

  // host: overrides the saved address, e.g. from the command line.
  // onLive(event): everything that the server reports by itself, see live.cjs.
  // onPacket(event): every UCP packet, see engine.cjs; only for showing it.
  constructor(folder, { host, ucpPort = 9000, apiPort = 8443, onLive = () => {}, onPacket = () => {} } = {}) {
    this.onPacket = onPacket;
    this.live = new LiveUpdates((request) => this.api.stream({ path: "/live/", ...request }), onLive);
    fs.mkdirSync(folder, { recursive: true });
    this.#knownFile = path.join(folder, "known_servers.json");
    this.#hostFile = path.join(folder, "server.json");
    this.ucpPort = ucpPort;
    this.apiPort = apiPort;
    this.#use(host || readJson(this.#hostFile).host || "127.0.0.1");
  }

  get #ucpName() {
    return `${this.host}:${this.ucpPort}`;
  }

  get #apiName() {
    return `https://${this.host}:${this.apiPort}`;
  }

  #remember(name, key) {
    // Written to a second file first, so a crash cannot leave a half-written one.
    const next = JSON.stringify({ ...readJson(this.#knownFile), [name]: key }); // leaves undefined out
    fs.writeFileSync(`${this.#knownFile}.new`, next);
    fs.renameSync(`${this.#knownFile}.new`, this.#knownFile);
  }

  #use(host) {
    this.live.stop();
    this.ucp?.close();
    this.#started = undefined;
    this.host = host;

    // Chat still works until the restart if a key cannot be saved.
    const save = (name) => (key) => {
      try {
        this.#remember(name, key);
      } catch (err) {
        console.error(`cannot save the server key: ${err.message}`);
      }
    };
    const known = readJson(this.#knownFile);
    const ucpKey = known[this.#ucpName];
    this.ucp = new UCPClient({ trustedKey: ucpKey ? Buffer.from(ucpKey, "hex") : null });
    this.ucp.loss.rate = this.#lossRate;
    this.ucp.on("packet", this.onPacket);
    const saveUcpKey = save(this.#ucpName);
    this.ucp.on("server-key", (key) => saveUcpKey(key.toString("hex")));
    this.api = new ApiClient({
      host, port: this.apiPort, certificate: known[this.#apiName], onTrust: save(this.#apiName),
    });
  }

  setHost(host) {
    const name = String(host).trim();
    if (!HOST_PATTERN.test(name)) throw new Error("Enter an address like 192.168.1.5");
    if (name === this.host) return;
    fs.writeFileSync(this.#hostFile, JSON.stringify({ host: name }));
    this.#use(name);
  }

  // Trust whatever this server shows next, e.g. after it was reinstalled.
  forget() {
    this.#remember(this.#ucpName, undefined);
    this.#remember(this.#apiName, undefined);
    this.#use(this.host);
  }

  setLossRate(rate) {
    this.ucp.loss.rate = rate;
    this.#lossRate = rate;
  }

  async send({ msgId, token, chat, text, fileId, replyTo }) {
    try {
      const { ucp } = this;
      const payload = encodeMessage({ token, chat, text, fileId, replyTo });
      this.#started ??= ucp.start(this.host, this.ucpPort).catch((err) => {
        if (this.ucp === ucp) this.#started = undefined; // try again on the next send
        throw err;
      });
      await this.#started;
      return await ucp.send(payload, msgId);
    } catch (err) {
      return { status: "error", msgId, attempts: 0, error: err.message };
    }
  }

  settings() {
    const { ucp } = this;
    return {
      host: this.host,
      server: this.#ucpName,
      serverKey: ucp.trustedKey && fingerprint(ucp.trustedKey),
      certificate: this.api.fingerprint,
      connected: ucp.connected,
      timeoutMs: ucp.timeoutMs,
      maxRetries: ucp.maxRetries,
      lossRate: ucp.loss.rate,
    };
  }

  close() {
    this.live.stop();
    this.ucp.close();
  }
}

module.exports = { ServerConnection };
