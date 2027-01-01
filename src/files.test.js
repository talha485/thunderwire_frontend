// Run:  npm run test:ucp
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileProblem, fileTime, formatSize, isSmall, kindOf, MAX_FILE_BYTES } from "./files.js";

const { safeName } = createRequire(import.meta.url)("../electron/save-file.cjs");

test("the ending decides how a file is shown", () => {
  assert.deepEqual(["Holiday.JPG", "a.weba", "b.mp4"].map((name) => kindOf({ name })), ["image", "audio", "video"]);
  for (const name of ["a.svg", "a.html", "png", "a.png.exe", "constructor"]) assert.equal(kindOf({ name }), "other", name);
  assert.equal(isSmall({ size: 11 * 2 ** 20 }), false);
  assert.equal(fileTime(new Date(2027, 0, 5, 9, 4)), "2027-01-05 09.04");
});

test("files that cannot be sent are explained", () => {
  assert.equal(fileProblem({ name: "a", size: MAX_FILE_BYTES }), "");
  assert.match(fileProblem({ name: "a", size: MAX_FILE_BYTES + 1 }), /larger than 25.0 MB/);
  assert.match(fileProblem({ name: "a", size: 0 }), /empty/);
  assert.deepEqual([5, 2048, 3 * 2 ** 20].map(formatSize), ["5 B", "2 KB", "3.0 MB"]);
});

test("a received name cannot point to another folder or a Windows device", () => {
  assert.equal(safeName("..\\..\\x/evil.exe"), "evil.exe");
  assert.equal(safeName('a<b>:"c?.txt. '), "a_b___c_.txt");
  assert.deepEqual(["con", "NUL.txt", "", ".."].map(safeName), ["file_con", "file_NUL.txt", "file_", "file_"]);
  assert.equal(safeName("رپورٹ.pdf"), "رپورٹ.pdf");
});
