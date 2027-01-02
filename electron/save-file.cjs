// "Save" and "Open" for received files. Programs are never opened, only saved.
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

// Documents, pictures, sound and video. No programs, scripts, web pages or Office files with macros.
const CAN_OPEN = new Set((
  "pdf txt csv md log rtf docx xlsx pptx odt ods odp png jpg jpeg gif webp bmp mp3 wav ogg m4a weba mp4 webm"
).split(" "));

// Puts a copy into folder and opens it with open(path), which returns an error text or "".
// The copy is read-only: changes would be lost, so programs offer "Save as".
async function openReceivedFile(folder, { id, name, bytes }, open) {
  const clean = safeName(name);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return "This file cannot be opened.";
  if (!CAN_OPEN.has(path.win32.extname(clean).slice(1).toLowerCase())) return "For safety, this type can only be saved";
  const file = path.join(folder, id, clean);
  const exists = await fs.access(file).then(() => true, () => false); // maybe it is still open
  if (!exists) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const unfinished = path.join(folder, id, "unfinished");
    await writeReceivedFile(unfinished, bytes);
    await fs.chmod(unfinished, 0o444);
    await fs.rename(unfinished, file);
  }
  return (await open(file)) ? "No program on this computer can open it. Use Save." : "";
}

module.exports = { safeName, writeReceivedFile, openReceivedFile };
