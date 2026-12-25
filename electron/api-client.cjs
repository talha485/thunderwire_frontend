// HTTPS client for the Django API. It runs in the main process, because there we
// can check the server's own certificate ourselves.
//
// Same rule as for the UCP key: remember the certificate at the first contact and
// refuse a different one later. Every request is sent only after that check.
const https = require("node:https");
const tls = require("node:tls");
const { createHash, X509Certificate } = require("node:crypto");

const CONNECT_TIMEOUT_MS = 5_000; // a wrong or blocked address should be noticed quickly
const TIMEOUT_MS = 20_000; // the server may be busy, e.g. checking passwords

function limitConnectTime(socket) {
  const timer = setTimeout(() => socket.destroy(new Error("connect timeout")), CONNECT_TIMEOUT_MS);
  socket.once("secureConnect", () => clearTimeout(timer));
  socket.once("close", () => clearTimeout(timer));
}

class ApiClient {
  #learning = null; // Promise, shared by requests that start together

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
  async request({ path, method = "GET", token, body }) {
    try {
      if (typeof path !== "string" || !path.startsWith("/")) throw new Error("bad path");
      if (!this.certificate) await (this.#learning ??= this.#learn().finally(() => (this.#learning = null)));
      return await this.#send(path, method, token, body);
    } catch (err) {
      const changed = /CERT|SIGNATURE|VERIFY/.test(err.code ?? "");
      return {
        error: changed
          ? "The server identity has changed. Only continue if the server was reinstalled."
          : "Cannot reach the server. Is it running, and is the server address right?",
      };
    }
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

  #send(path, method, token, body) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { Accept: "application/json", Host: `localhost:${this.port}` };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) Object.assign(headers, { "Content-Type": "application/json", "Content-Length": payload.length });

    return new Promise((resolve, reject) => {
      const request = https.request({
        host: this.host, port: this.port, path: `/api${path}`, method, headers,
        agent: false, // a new connection, so the certificate is checked every time
        ca: this.certificate, // the only certificate that is accepted
        checkServerIdentity: () => undefined, // it is this exact certificate, whatever its name
      }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          let data = null;
          try {
            data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            // 204 has no body; an error page is not JSON
          }
          resolve({ status: response.statusCode, data });
        });
      });
      request.on("socket", limitConnectTime);
      request.setTimeout(TIMEOUT_MS, () => request.destroy(new Error("timeout")));
      request.on("error", reject);
      request.end(payload);
    });
  }
}

module.exports = { ApiClient };
