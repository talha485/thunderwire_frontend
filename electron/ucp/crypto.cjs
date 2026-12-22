// UCP encryption, client side. Twin file: thunderwire_backend/ucp/crypto.py
// (the handshake and the reasons behind it are documented there).
const crypto = require("node:crypto");
const { build, PacketError, FLAG_ENCRYPTED, HEADER_SIZE, CRC_OFFSET, MAX_PAYLOAD } = require("./packet.cjs");

const PROTOCOL = Buffer.from("UCP v1 X25519 HKDF-SHA256 AES-256-GCM");
const KEY_SIZE = 32;
const TAG_SIZE = 16;
const MAX_PLAINTEXT = MAX_PAYLOAD - TAG_SIZE;

// The packet number is the nonce; it is never used twice with one key.
const nonceOf = (header) => Buffer.concat([Buffer.alloc(4), header.subarray(14, 22)]);

class SecureChannel {
  #sendKey;
  #receiveKey;

  constructor(sendKey, receiveKey) {
    this.#sendKey = sendKey;
    this.#receiveKey = receiveKey;
  }

  // Returns the finished datagram for a plaintext packet.
  seal(packet) {
    const plaintext = packet.payload ?? Buffer.alloc(0);
    if (plaintext.length > MAX_PLAINTEXT) {
      throw new PacketError(`payload too large (max ${MAX_PLAINTEXT} bytes)`);
    }
    // Build once with an empty body to get the exact header to authenticate.
    const blank = { ...packet, flags: FLAG_ENCRYPTED, payload: Buffer.alloc(plaintext.length + TAG_SIZE) };
    const header = build(blank).subarray(0, CRC_OFFSET);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.#sendKey, nonceOf(header), { authTagLength: TAG_SIZE });
    cipher.setAAD(header);
    const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return build({ ...blank, payload: Buffer.concat([body, cipher.getAuthTag()]) });
  }

  // Returns the packet with its plaintext, or throws PacketError.
  open(packet, datagram) {
    const end = datagram.length - TAG_SIZE;
    if (end < HEADER_SIZE) throw new PacketError("decryption failed");
    const header = datagram.subarray(0, CRC_OFFSET);
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.#receiveKey, nonceOf(header), { authTagLength: TAG_SIZE });
    decipher.setAAD(header);
    decipher.setAuthTag(datagram.subarray(end));
    try {
      const payload = Buffer.concat([decipher.update(datagram.subarray(HEADER_SIZE, end)), decipher.final()]);
      return { ...packet, flags: 0, payload };
    } catch {
      throw new PacketError("decryption failed");
    }
  }
}

const rawPublicKey = (key) => Buffer.from(key.export({ format: "jwk" }).x, "base64url");

function shared(privateKey, publicBytes) {
  try {
    const publicKey = crypto.createPublicKey({
      format: "jwk", key: { kty: "OKP", crv: "X25519", x: publicBytes.toString("base64url") },
    });
    return crypto.diffieHellman({ privateKey, publicKey });
  } catch {
    throw new PacketError("invalid public key");
  }
}

function derive(oneTimeSecret, permanentSecret, connectionId, hello, oneTime, permanent) {
  const id = Buffer.alloc(8);
  id.writeBigUInt64BE(connectionId);
  const transcript = crypto.createHash("sha256")
    .update(Buffer.concat([PROTOCOL, id, hello, oneTime, permanent])).digest();
  const keys = Buffer.from(crypto.hkdfSync(
    "sha256", Buffer.concat([oneTimeSecret, permanentSecret]), transcript, "ucp keys", 96));
  return {
    toServer: keys.subarray(0, 32),
    toClient: keys.subarray(32, 64),
    proof: crypto.createHmac("sha256", keys.subarray(64)).update(transcript).digest(),
  };
}

class ClientHandshake {
  #privateKey;
  #connectionId;

  constructor(connectionId, privateKey = crypto.generateKeyPairSync("x25519").privateKey) {
    this.#privateKey = privateKey;
    this.#connectionId = connectionId;
    this.hello = rawPublicKey(crypto.createPublicKey(privateKey));
  }

  // Returns { channel, serverKey }, or throws PacketError.
  finish(welcome) {
    if (welcome.length !== 3 * KEY_SIZE) throw new PacketError("malformed WELCOME");
    const oneTime = welcome.subarray(0, 32);
    const permanent = welcome.subarray(32, 64);
    const keys = derive(shared(this.#privateKey, oneTime), shared(this.#privateKey, permanent),
      this.#connectionId, this.hello, oneTime, permanent);
    if (!crypto.timingSafeEqual(welcome.subarray(64), keys.proof)) {
      throw new PacketError("server could not prove its identity");
    }
    return { channel: new SecureChannel(keys.toServer, keys.toClient), serverKey: Buffer.from(permanent) };
  }
}

// Short form of a public key that two people can compare by eye.
function fingerprint(publicKey) {
  return crypto.createHash("sha256").update(publicKey).digest("hex").slice(0, 16).match(/.{4}/g).join(" ");
}

module.exports = { MAX_PLAINTEXT, SecureChannel, ClientHandshake, fingerprint, derive, shared, rawPublicKey };
