// "Save" for a received file: asks where, then writes it. Nothing is ever opened.
const fs = require("node:fs/promises");
const path = require("node:path");

// The sender chose this name, so it may contain anything.
function safeName(name) {
  const clean = path.win32.basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)?(\.|$)/i.test(clean) ? `file_${clean}` : clean;
}

async function writeReceivedFile(file, bytes) {
  await fs.writeFile(file, Buffer.from(bytes));
  // Like a browser does: tells Windows that the file came from someone else, so
  // it warns before running a program. Not possible on every kind of disk.
  if (process.platform === "win32") {
    await fs.writeFile(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n").catch(() => {});
  }
}

module.exports = { safeName, writeReceivedFile };
