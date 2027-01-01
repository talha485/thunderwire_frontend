// Run:  npm run test:ucp
// test_certificates.json holds two throw-away certificates made only for this file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const certificates = require("./test_certificates.json");
const { ServerConnection } = require("./server-connection.cjs");

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thunderwire-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
};

// Answers with what it received, so the tests can see it.
async function startServer(t, name, port = 0) {
  const { pem } = certificates[name];
  const seen = [];
  const server = https.createServer({ key: pem, cert: pem }, async (req, res) => {
    if (req.url === "/api/live/") {
      seen.push(req.headers.authorization);
      if (req.headers.authorization !== "Bearer good") return res.writeHead(401).end("{}");
      res.writeHead(200).write('{"type":"hello"}\n{"type":"pi');
      return setTimeout(() => res.end(`ng"}\n{"type":"n","n":${seen.length},"text":"سلام"}\n`), 50);
    }
    if (req.url === "/api/files/1/") return res.writeHead(200).end(Buffer.from([0, 255, 123]));
    if (req.url === "/api/files/") {
      const chunks = await req.toArray();
      seen.push({ name: req.headers["content-disposition"], bytes: [...Buffer.concat(chunks)] });
      return res.writeHead(201).end('{"id":"1"}');
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ url: req.url, method: req.method, token: req.headers.authorization, body });
    if (req.url === "/api/logout/") return res.writeHead(204).end();
    if (req.url === "/api/broken/") return res.writeHead(500).end("<html>");
    res.writeHead(200).end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const stop = () => new Promise((resolve) => server.close(resolve));
  t.after(() => server.listening && stop());
  return { seen, stop, port: server.address().port };
}

const connect = (t, dir, options) => {
  const connection = new ServerConnection(dir, options);
  t.after(() => connection.close());
  return connection;
};

test("requests carry the token and body, and any answer is reported", async (t) => {
  const server = await startServer(t, "server");
  const { api } = connect(t, folder(t), { apiPort: server.port });
  const answer = await api.request({ path: "/x/?with=2", method: "POST", token: "abc", body: { a: "سلام" } });
  assert.deepEqual(answer, { status: 200, data: { ok: true } });
  assert.deepEqual(server.seen, [{ url: "/api/x/?with=2", method: "POST", token: "Bearer abc", body: '{"a":"سلام"}' }]);
  assert.deepEqual(await api.request({ path: "/logout/", method: "POST" }), { status: 204, data: null });
  assert.deepEqual(await api.request({ path: "/broken/" }), { status: 500, data: null });
});

test("files are sent and received byte by byte", async (t) => {
  const server = await startServer(t, "server");
  const { api } = connect(t, folder(t), { apiPort: server.port });
  const file = { name: "it's (1) سلام.png", bytes: new Uint8Array([0, 255, 10]) };
  assert.deepEqual(await api.request({ path: "/files/", method: "POST", file }), { status: 201, data: { id: "1" } });
  assert.deepEqual(server.seen, [{
    name: "attachment; filename*=UTF-8''it%27s%20%281%29%20%D8%B3%D9%84%D8%A7%D9%85.png", bytes: [0, 255, 10],
  }]);
  assert.deepEqual([...(await api.request({ path: "/files/1/", binary: true })).data], [0, 255, 123]);
});

// A slow network between the app and the server.
async function slowNetwork(t, target, bytesPerSecond) {
  const proxy = net.createServer((client) => {
    const server = net.connect(target, "127.0.0.1");
    server.pipe(client);
    client.on("data", (data) => {
      server.write(data);
      client.pause();
      setTimeout(() => client.resume(), (data.length / bytesPerSecond) * 1000);
    });
    client.on("close", () => server.destroy()).on("error", () => {});
    server.on("close", () => client.destroy()).on("error", () => {});
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => proxy.close());
  return proxy.address().port;
}

test("a slow upload is not cut off while it makes progress", async (t) => {
  const server = await startServer(t, "server");
  const { api } = connect(t, folder(t), { apiPort: await slowNetwork(t, server.port, 4e6) });
  api.timeoutMs = 1000; // instead of 20 s
  const startedAt = performance.now();
  const bytes = new Uint8Array(12 * 2 ** 20);
  const answer = await api.request({ path: "/files/", method: "POST", file: { name: "big", bytes } });
  assert.equal(answer.status, 201);
  assert.equal(server.seen[0].bytes.length, bytes.length);
  assert.ok(performance.now() - startedAt > 3 * api.timeoutMs);
});

test("live updates arrive line by line, reconnect, and stop", async (t) => {
  const server = await startServer(t, "server");
  const events = [];
  const connection = connect(t, folder(t), { apiPort: server.port, onLive: (event) => events.push(event) });
  const until = async (count) => {
    while (events.length < count) await new Promise((resolve) => setTimeout(resolve, 20));
  };
  connection.live.start("good");
  await until(5);
  assert.deepEqual(events.slice(0, 5), [ // the server ends every request after one event
    { type: "hello" }, { type: "n", n: 1, text: "سلام" }, { type: "offline", status: undefined },
    { type: "hello" }, { type: "n", n: 2, text: "سلام" },
  ]);
  connection.live.start("expired");
  events.length = 0;
  await until(1);
  await new Promise((resolve) => setTimeout(resolve, 700)); // no second try with a dead token
  assert.deepEqual(events, [{ type: "offline", status: 401 }]);
  connection.live.stop();
});

test("a different certificate is refused before anything is sent", async (t) => {
  const dir = folder(t);
  const real = await startServer(t, "server");
  const { port } = real;
  const first = connect(t, dir, { apiPort: port });
  await Promise.all([first.api.request({ path: "/a/" }), first.api.request({ path: "/b/" })]);
  assert.equal(first.settings().certificate, certificates.server.fingerprint); // same as the server prints
  await real.stop();

  const fake = await startServer(t, "impostor", port);
  for (const connection of [first, connect(t, dir, { apiPort: port })]) { // also after an app restart
    const answer = await connection.api.request({ path: "/login/", method: "POST", body: { password: "secret" } });
    assert.match(answer.error, /identity has changed/);
  }
  assert.equal(fake.seen.length, 0);

  first.forget(); // the user says the server was reinstalled
  assert.equal((await first.api.request({ path: "/a/" })).status, 200);
});

test("an unreachable server is an error message, not an exception", async (t) => {
  const server = await startServer(t, "server");
  await server.stop();
  const { api } = connect(t, folder(t), { apiPort: server.port });
  assert.match((await api.request({ path: "/a/" })).error, /Cannot reach the server/);
});

test("a server that does not answer is noticed in about 5 seconds", async (t) => {
  const silent = require("node:net").createServer(() => {}); // accepts, but never speaks TLS
  await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
  t.after(() => silent.close());
  const { port } = silent.address();
  const learned = connect(t, folder(t), { apiPort: port });
  const known = connect(t, folder(t), { apiPort: port });
  known.api.certificate = certificates.server.pem;
  const started = Date.now();
  for (const { error } of await Promise.all([learned, known].map((c) => c.api.request({ path: "/a/" })))) {
    assert.match(error, /Cannot reach the server/);
  }
  assert.ok(Date.now() - started < 7000);
});

test("the server address is checked, saved, and keeps the loss setting", (t) => {
  const dir = folder(t);
  const connection = connect(t, dir);
  connection.setLossRate(0.2);
  for (const bad of ["", "http://x", "a b", "1.2.3.4:80", "-x"]) assert.throws(() => connection.setHost(bad), bad);
  connection.setHost(" 192.168.1.5 ");
  assert.equal(connection.settings().server, "192.168.1.5:9000");
  assert.equal(connection.settings().lossRate, 0.2);
  assert.equal(connect(t, dir).host, "192.168.1.5"); // after a restart
  assert.equal(connect(t, dir, { host: "10.0.0.1" }).host, "10.0.0.1"); // command line wins
});

test("a damaged key file is not ignored", (t) => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, "known_servers.json"), "{");
  assert.throws(() => new ServerConnection(dir), SyntaxError);
});
