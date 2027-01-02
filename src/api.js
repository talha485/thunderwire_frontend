// api.js - the ONLY place the frontend talks to the Django backend.
// Every screen imports functions from here instead of calling fetch directly.

// In the desktop app the main process makes the requests: over HTTPS, and only to
// the server whose certificate it knows (electron/api-client.cjs). This address is
// only for opening the page in a normal browser during development.
const BASE_URL = import.meta.env?.VITE_API_URL ?? "http://127.0.0.1:8000/api";

// ---- token storage -------------------------------------------------------
// localStorage survives page reloads, so the user stays logged in after F5.
// In Electron each window's userData dir gets its own localStorage.

export function getToken() {
  return localStorage.getItem("tw_token");
}

export function getCurrentUser() {
  const raw = localStorage.getItem("tw_user");
  return raw ? JSON.parse(raw) : null;
}

function saveSession(token, user) {
  localStorage.setItem("tw_token", token);
  localStorage.setItem("tw_user", JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem("tw_token");
  localStorage.removeItem("tw_user");
}

// Told once when the server no longer accepts the token; store.js then shows the sign-in page.
let sessionOver = () => {};
export const onSessionOver = (listener) => (sessionOver = listener);

// ---- core request helper -------------------------------------------------
// Adds the token, sends JSON, and turns any non-2xx response into a
// thrown Error whose .message is something you can show in the UI.

async function request(path, { method = "GET", body, file, binary, auth = true } = {}) {
  const token = auth ? getToken() : null;
  const send = globalThis.window?.api?.request ?? browserRequest;
  const { status, data, error } = await send({ path, method, token, body, file, binary });
  if (error) throw new Error(error);

  if (status < 200 || status > 299) {
    // A stale/expired token: forget it so the app falls back to the login screen.
    // Only that token: the user may have signed in again while we were waiting.
    if (status === 401 && auth && token && getToken() === token) {
      clearSession();
      sessionOver();
    }
    throw new Error(extractError(data ?? {}, status));
  }
  return data;
}

async function browserRequest({ path, method, token, body }) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  try {
    const response = await fetch(BASE_URL + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    // 204 No Content (logout) has no body to parse
    return { status: response.status, data: await response.json().catch(() => null) };
  } catch {
    return { error: "Cannot reach the server. Is Django running?" };
  }
}

// Backend error shapes we have to handle:
//   {"error": "username already taken"}          <- our own APIViews
//   {"detail": "token expired"}                  <- DRF auth/permission errors
//   {"content": ["message cannot be empty"]}     <- DRF serializer validation
function extractError(data, status) {
  if (data.error) return data.error;
  if (data.detail) return data.detail;
  const firstField = Object.keys(data)[0];
  if (firstField) {
    const msg = data[firstField];
    return Array.isArray(msg) ? `${firstField}: ${msg[0]}` : String(msg);
  }
  return `Request failed (${status})`;
}

// ---- endpoints -----------------------------------------------------------

export async function register(username, email, password) {
  return request("/register/", { method: "POST", body: { username, email, password }, auth: false });
}

// Step 1: the server emails a 6-digit code. It does not say whether the account exists.
export async function forgotPassword(email) {
  return request("/password/forgot/", { method: "POST", body: { email }, auth: false });
}

// Step 2: the code and a new password.
export async function resetPassword(email, code, newPassword) {
  return request("/password/reset/", { method: "POST", body: { email, code, new_password: newPassword }, auth: false });
}

export async function login(username, password) {
  const data = await request("/login/", { method: "POST", body: { username, password }, auth: false });
  saveSession(data.token, data.user);
  return data.user;
}

export async function logout() {
  try {
    await request("/logout/", { method: "POST" });
  } finally {
    clearSession(); // even if the server call fails, drop the local token
  }
}

export async function changePassword(oldPassword, newPassword) {
  return request("/password/", { method: "POST", body: { old_password: oldPassword, new_password: newPassword } });
}

export async function changeEmail(email, password) {
  return request("/email/", { method: "POST", body: { email, password } });
}

// chat is always "u5" (direct messages with user 5) or "g3" (group 3).

// { me, users, groups } with unread counts: everything the sidebar needs.
export async function getOverview() {
  return request("/overview/");
}

// The newest 50 messages; before = 50 older ones; since = everything from that id on.
export async function getHistory(chat, { before, since } = {}) {
  const extra = before ? `&before=${before}` : since ? `&since=${since}` : "";
  return request(`/messages/history/?chat=${chat}${extra}`);
}

export async function searchMessages(words) {
  return request(`/messages/search/?q=${encodeURIComponent(words)}`);
}

export async function editMessage(msgId, content) {
  return request(`/messages/${msgId}/`, { method: "PATCH", body: { content } });
}

// Delete for me: the others keep it.
export async function hideMessage(msgId) {
  return request(`/messages/${msgId}/hide/`, { method: "POST" });
}

// Delete for everyone.
export async function deleteMessage(msgId) {
  return request(`/messages/${msgId}/`, { method: "DELETE" });
}

// The same emoji a second time takes it back.
export async function react(msgId, emoji) {
  return request(`/messages/${msgId}/react/`, { method: "POST", body: { emoji } });
}

export async function markRead(chat, messageId) {
  return request("/read/", { method: "POST", body: { chat, message_id: messageId } });
}

export async function sendTyping(chat, stopped) {
  return request("/typing/", { method: "POST", body: { chat, stopped } });
}

export async function createGroup(name, isPublic, memberIds) {
  return request("/groups/", { method: "POST", body: { name, is_public: isPublic, member_ids: memberIds } });
}

export async function addMembers(groupId, memberIds) {
  return request(`/groups/${groupId}/members/`, { method: "POST", body: { member_ids: memberIds } });
}

export async function joinGroup(groupId) {
  return request(`/groups/${groupId}/join/`, { method: "POST" });
}

export async function leaveGroup(groupId) {
  return request(`/groups/${groupId}/leave/`, { method: "POST" });
}

export async function setStatus(status) {
  return request("/profile/", { method: "PATCH", body: { status } });
}

// bytes: a small JPEG, or null to remove the photo.
export async function setPhoto(bytes) {
  return bytes
    ? request("/profile/photo/", { method: "POST", file: { name: "photo.jpg", bytes } })
    : request("/profile/photo/", { method: "DELETE" });
}

export async function getPhoto(userId) {
  return request(`/users/${userId}/photo/`, { binary: true });
}

// Call set-up between two apps, see call.js. Resolves to { online }.
export async function sendSignal(chat, callId, kind, data = null) {
  return request("/calls/signal/", { method: "POST", body: { chat, call_id: callId, kind, data } });
}

// seconds: null if nobody answered.
export async function logCall(chat, callId, video, seconds) {
  return request("/calls/log/", { method: "POST", body: { chat, call_id: callId, video, seconds } });
}

// Only in the desktop app. Resolves to { id, name, size }; a UCP message with this
// id then makes the file appear in the chat.
export async function uploadFile(chat, name, bytes) {
  return request(`/files/?chat=${chat}`, { method: "POST", file: { name, bytes } });
}

export async function downloadFile(id) {
  return request(`/files/${id}/`, { binary: true });
}

// Sending goes over UCP, not HTTP: see outbox.js.
