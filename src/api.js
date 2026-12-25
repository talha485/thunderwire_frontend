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

// ---- core request helper -------------------------------------------------
// Adds the token, sends JSON, and turns any non-2xx response into a
// thrown Error whose .message is something you can show in the UI.

async function request(path, { method = "GET", body, auth = true } = {}) {
  const token = auth ? getToken() : null;
  const send = globalThis.window?.api?.request ?? browserRequest;
  const { status, data, error } = await send({ path, method, token, body });
  if (error) throw new Error(error);

  if (status < 200 || status > 299) {
    // A stale/expired token: forget it so the app falls back to the login screen.
    // Only that token: the user may have signed in again while we were waiting.
    if (status === 401 && auth && getToken() === token) clearSession();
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

export async function register(username, password) {
  return request("/register/", { method: "POST", body: { username, password }, auth: false });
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

export async function listUsers() {
  return request("/users/list/");
}

// Without an id: my newest messages from all conversations.
export async function getHistory(withUserId) {
  return request(withUserId ? `/messages/history/?with=${withUserId}` : "/messages/history/");
}

// Sending goes over UCP, not HTTP: see outbox.js.
