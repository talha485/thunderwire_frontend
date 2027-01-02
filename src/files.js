// files.js - files in chats: limits, previews and saving.
import { downloadFile } from "./api.js";

export const MAX_FILE_BYTES = 25 * 2 ** 20; // same limit in the backend's settings.py
const MAX_PREVIEW_BYTES = 10 * 2 ** 20; // larger ones are loaded only after a click
const KEPT_FILES = 30;

// What the app can show itself. SVG is left out because it can contain scripts.
const TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", weba: "audio/webm",
  mp4: "video/mp4", webm: "video/webm",
};

const typeOf = (name) => TYPES[/\.(\w+)$/.exec(name)?.[1].toLowerCase()];
// "image", "audio", "video" or "other"
export const kindOf = ({ name }) => typeOf(name)?.split("/")[0] ?? "other";
export const isSmall = ({ size }) => size <= MAX_PREVIEW_BYTES;

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

// Why this file cannot be sent, or "".
export function fileProblem({ name, size }) {
  if (size === 0) return `"${name}" is empty or a folder.`;
  if (size > MAX_FILE_BYTES) return `"${name}" is larger than ${formatSize(MAX_FILE_BYTES)}.`;
  return "";
}

// Files that were already loaded, so switching chats does not load them again.
const loaded = new Map(); // id -> promise of bytes, oldest first

function load(id) {
  if (!loaded.has(id)) {
    const bytes = downloadFile(id);
    loaded.set(id, bytes);
    bytes.catch(() => loaded.delete(id)); // the next try asks the server again
    if (loaded.size > KEPT_FILES) loaded.delete(loaded.keys().next().value);
  }
  return loaded.get(id);
}

// For <img>, <audio> and <video>. The caller must revoke it after use.
export async function fileUrl({ id, name }) {
  return URL.createObjectURL(new Blob([await load(id)], { type: typeOf(name) }));
}

// Resolves to true if the user saved it, false if they changed their mind.
export async function saveFile({ id, name }) {
  const bytes = await (loaded.get(id) ?? downloadFile(id));
  const { saved, error } = await window.desktop.saveFile({ name, bytes });
  if (error) throw new Error(error);
  return saved;
}

// Opens it with the normal program for this kind of file, without saving it first.
export async function openFile({ id, name }) {
  const bytes = await (loaded.get(id) ?? load(id));
  const { error } = await window.desktop.openFile({ id, name, bytes });
  if (error) throw new Error(error);
}

// "2027-01-01 15.04" for the names of voice messages
export const fileTime = (date = new Date()) => {
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}.${two(date.getMinutes())}`;
};

// A square JPEG of 256 x 256 pixels, cut from the middle of any picture.
export async function makePhoto(file) {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const canvas = new OffscreenCanvas(256, 256);
  const draw = canvas.getContext("2d");
  draw.fillStyle = "white"; // behind transparent pictures
  draw.fillRect(0, 0, 256, 256);
  draw.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, 256, 256);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
}
