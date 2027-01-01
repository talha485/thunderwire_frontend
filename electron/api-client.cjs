// HTTPS client for the Django API. It runs in the main process, because there we
// can check the server's own certificate ourselves.
//
// Same rule as for the UCP key: remember the certificate at the first contact and
// refuse a different one later. Every request is sent only after that check.
const https = require("node:https");
const { Readable } = require("node:stream");
const tls = require("node:tls");
const { createHash, X509Certificate } = require("node:crypto");

const CONNECT_TIMEOUT_MS = 5_000; // a wrong or blocked address should be noticed quickly
const TIMEOUT_MS = 20_000; // without any progress; the server may be busy, e.g. checking passwords

const UPLOAD_PATIENCE = 6; // times longer: the last megabytes wait unseen in the buffers of Windows
const PIECE = 64 * 1024;

// Node counts one big write as silence until all of it is sent, so a large file
// on a slow network would run into the timeout. Small pieces show the progress.
function* pieces(bytes) {
  for (let at = 0; at < bytes.length; at += PIECE) yield bytes.subarray(at, at + PIECE);
}

function limitConnectTime(socket) {
  const timer = setTimeout(() => socket.destroy(new Error("connect timeout")), CONNECT_TIMEOUT_MS);
  socket.once("secureConnect", () => clearTimeout(timer));
  socket.once("close", () => clearTimeout(timer));
}

class ApiClient {
  #learning = null; // Promise, shared by requests that start together
  timeoutMs = TIMEOUT_MS;

  // certificate: PEM text, or null to trust the first one seen.
  // onTrust(pem) is called when a certificate is trusted for the first time.
  constructor({ host, port, certificate = null, onTrust = () => {} }) {
    Object.assign(this, { host, port, certificate, onTrust });
  }

  get fingerprint() {
    if (!this.certificate) return null;
    const der = new X509Certificate(this.certificate).raw;
    return createHash("sha256").update(der).digest("hex").slice(0, 16).match(/.{4}/g).join(" ");
  }

  // Resolves to { status, data } or { error } if there was no usable answer.
  // file: { name, bytes } is sent instead of a JSON body.
  // binary: a successful answer is a file, so data is its bytes.
  async request({ path, method = "GET", token, body, file, binary }) {
    try {
      if (typeof path !== "string" || !path.startsWith("/")) throw new Error("bad path");
      if (!this.certificate) await (this.#learning ??= this.#learn().finally(() => (this.#learning = null)));
      return await this.#send({ path, method, token, body, file, binary });
    } catch (err) {
      const changed = /CERT|SIGNATURE|VERIFY/.test(err.code ?? "");
      return {
        error: changed
          ? "The server identity has changed. Only continue if the server was reinstalled."
          : "Cannot reach the server. Is it running, and is the server address right?",
      };
    }
  }

  // A request that stays open. onEvent(object) is called for every line of JSON,
  // onEnd(status) once at the end; status is undefined without an answer.
  // Returns a function that closes the request.
  stream({ path, token, onEvent, onEnd }) {
    let request = null;
    let ended = false;
    const end = (status) => {
      if (ended) return;
      ended = true;
      request?.destroy();
      onEnd(status);
    };
    const open = async () => {
      if (!this.certificate) await (this.#learning ??= this.#learn().finally(() => (this.#learning = null)));
      if (ended) return;
      request = https.request({
        ...this.#target(path), method: "GET", headers: { Host: `localhost:${this.port}`, Authorization: `Bearer ${token}` },
      }, (response) => {
        if (response.statusCode !== 200) return end(response.statusCode);
        response.setEncoding("utf8");
        let rest = "";
        response.on("data", (text) => {
          const lines = (rest + text).split("\n");
          rest = lines.pop();
          for (const line of lines) if (!ended) onEvent(JSON.parse(line));
        });
        response.on("error", () => end());
        response.on("close", () => end());
      });
      request.on("socket", limitConnectTime);
      request.on("error", () => end());
      request.end();
    };
    open().catch(() => end());
    return () => end();
  }

  #target(path) {
    return {
      host: this.host, port: this.port, path: `/api${path}`,
      agent: false, // a new connection, so the certificate is checked every time
      ca: this.certificate, // the only certificate that is accepted
      checkServerIdentity: () => undefined, // it is this exact certificate, whatever its name
    };
  }

  async #learn() {
    const pem = await new Promise((resolve, reject) => {
      // Nothing is sent on this connection; it only fetches the certificate.
      const socket = tls.connect({ host: this.host, port: this.port, rejectUnauthorized: false }, () => {
        resolve(new X509Certificate(socket.getPeerCertificate().raw).toString());
        socket.destroy();
      });
      limitConnectTime(socket);
      socket.on("error", reject);
      socket.on("close", () => reject(new Error("connection closed"))); // no effect after resolve
    });
    this.certificate = pem;
    this.onTrust(pem);
  }

  #send({ path, method, token, body, file, binary }) {
    let payload = null;
    if (file) payload = Buffer.from(file.bytes);
    else if (body !== undefined) payload = Buffer.from(JSON.stringify(body));
    const headers = { Accept: "application/json", Host: `localhost:${this.port}` };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) {
      headers["Content-Length"] = payload.length;
      headers["Content-Type"] = file ? "application/octet-stream" : "application/json";
    }
    if (file) {
      const name = encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
      headers["Content-Disposition"] = `attachment; filename*=UTF-8''${name}`;
    }

    return new Promise((resolve, reject) => {
      const request = https.request({ ...this.#target(path), method, headers }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const content = Buffer.concat(chunks);
          if (binary && response.statusCode === 200) return resolve({ status: 200, data: content });
          let data = null;
          try {
            data = JSON.parse(content.toString("utf8"));
          } catch {
            // 204 has no body; an error page is not JSON
          }
          resolve({ status: response.statusCode, data });
        });
      });
      request.on("socket", limitConnectTime);
      request.setTimeout(this.timeoutMs * (file ? UPLOAD_PATIENCE : 1), () => request.destroy(new Error("timeout")));
      request.on("error", reject);
      if (file) Readable.from(pieces(payload)).pipe(request);
      else request.end(payload);
    });
  }
}

module.exports = { ApiClient };
