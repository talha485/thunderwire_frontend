const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { openReceivedFile } = require("./save-file.cjs");

test("documents open from a read-only copy; programs and odd names are refused", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "tw-open-"));
  const id = "8c6e5c4e-0b1f-4f43-9a51-2f3f0a9d1c11";
  const opened = [];
  const open = (name, { fileId = id, answer = "" } = {}) =>
    openReceivedFile(folder, { id: fileId, name, bytes: Buffer.from("%PDF") }, async (file) => (opened.push(file), answer));

  for (let i = 0; i < 2; i++) assert.equal(await open("Report 1.PDF"), ""); // the second time it exists
  assert.deepEqual(opened, [1, 2].map(() => path.join(folder, id, "Report 1.PDF")));
  assert.equal(await fs.readFile(opened[0], "utf8"), "%PDF");
  await assert.rejects(fs.writeFile(opened[0], "changed"));
  if (process.platform === "win32") assert.match(await fs.readFile(`${opened[0]}:Zone.Identifier`, "utf8"), /ZoneId=3/);

  assert.match(await open("b.docx", { answer: "no application" }), /No program/);
  opened.length = 0;
  for (const name of ["a.exe", "a.pdf.exe", "a.pdf.lnk", "a.bat", "a.js", "a.html", "a.svg", "a.docm", "a", "a.pdf:x.exe", "a.exe. "]) {
    assert.match(await open(name), /only be saved/, name);
  }
  assert.match(await open("a.pdf", { fileId: "../../x" }), /cannot be opened/);
  assert.deepEqual(opened, []);

  await fs.rm(folder, { recursive: true, force: true }); // also read-only ones, as at the next start
  await assert.rejects(fs.access(folder));
});
