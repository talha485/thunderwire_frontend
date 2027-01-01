// call.js - voice and video calls between two people, with screen sharing.
//
// WebRTC (built into Electron) sends sound and picture directly between the two
// computers, encrypted (DTLS-SRTP). It does not use UCP or our server. Only the
// set-up goes through the server, as "signals": offer, answer, ice, decline,
// hangup, busy.
//
// Both sides always reserve one audio and one video line. Camera and screen are
// put on the video line and taken off again without a new set-up. A small data
// channel tells the other side what is on it.
import { useSyncExternalStore } from "react";
import { getCurrentUser, logCall, sendSignal } from "./api.js";
import { onSignal } from "./store.js";
import { startRinging, stopRinging } from "./sounds.js";

const RING_MS = 40_000;
const CONNECT_MS = 20_000;
const LOST_MS = 12_000; // how long a bad connection may take to recover
const SHOW_END_MS = 3_500;

// status: idle | calling | ringing | connecting | active | ended
const idle = {
  status: "idle", peer: null, video: false, note: "", startedAt: null,
  muted: false, picture: "none", // what I send: none | camera | screen
  remote: { muted: false, picture: "none" },
  localStream: null, remoteStream: null,
  remoteSound: null, // only the sound: a player that also gets a video line waits for its first picture
};

let state = idle;
let call = null; // the technical side of the current call
const listeners = new Set();

function set(change) {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}
export const getCall = () => state;
export const useCall = () => useSyncExternalStore((listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
}, getCall);

const busy = () => !["idle", "ended"].includes(state.status);

function newCall({ id, peer, outgoing, video }) {
  call = {
    id, peer, outgoing, video, chat: `u${peer.id}`,
    pc: null, lines: null, channel: null, offer: null,
    earlyIce: [], // arrived before the other side's description
    timers: new Set(), lostTimer: null,
    sending: Promise.resolve(), // signals leave one after the other
    known: !outgoing, // the other side has got the offer
    offered: false, // the offer has left, so the other side may be ringing
    cameraBefore: false, // the camera was on when screen sharing began
  };
  return call;
}

function later(c, ms, action) {
  const timer = setTimeout(() => {
    c.timers.delete(timer);
    if (call === c) action();
  }, ms);
  c.timers.add(timer);
  return timer;
}

// Resolves to the server's answer. A failed signal ends a call that is being set up.
function signal(c, kind, data) {
  const sent = c.sending.then(() => sendSignal(c.chat, c.id, kind, data));
  c.sending = sent.catch((err) => {
    if (call === c && kind !== "hangup" && state.status !== "active") end(err.message, { tell: false });
  });
  return sent.catch(() => null);
}

// ---- microphone and camera -----------------------------------------------------

const PROBLEMS = {
  NotFoundError: "was not found",
  NotAllowedError: "is blocked in the Windows privacy settings",
  NotReadableError: "is used by another program",
};

async function openDevice(kind) {
  const name = kind === "audio" ? "Your microphone" : "Your camera";
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      kind === "audio"
        ? { audio: { echoCancellation: true, noiseSuppression: true } }
        : { video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
    return { track: stream.getTracks()[0], problem: "" };
  } catch (err) {
    return { track: null, problem: `${name} ${PROBLEMS[err.name] ?? "cannot be used"}.` };
  }
}

// A missing camera or microphone does not stop the call; the user is told.
async function openDevices(c) {
  const [audio, video] = await Promise.all([openDevice("audio"), c.video ? openDevice("video") : {}]);
  if (call !== c) {
    audio.track?.stop();
    video.track?.stop();
    return null;
  }
  const tracks = [audio.track, video.track].filter(Boolean);
  set({
    localStream: new MediaStream(tracks),
    muted: !audio.track,
    picture: video.track ? "camera" : "none",
    note: [audio.problem, video.problem].filter(Boolean).join(" "),
  });
  return { audio: audio.track ?? null, video: video.track ?? null };
}

// ---- the connection ------------------------------------------------------------

function createConnection(c) {
  // No STUN or TURN server: both computers are in the same network, maybe without internet.
  const pc = (c.pc = new RTCPeerConnection({ iceServers: [] }));
  const remoteStream = new MediaStream();
  set({ remoteStream });
  pc.ontrack = ({ track }) => {
    remoteStream.addTrack(track);
    if (track.kind === "audio" && call === c) set({ remoteSound: new MediaStream([track]) });
  };
  pc.onicecandidate = ({ candidate }) => candidate && call === c && signal(c, "ice", candidate.toJSON());
  pc.onconnectionstatechange = () => call === c && connectionChanged(c);

  c.channel = pc.createDataChannel("state", { negotiated: true, id: 0 });
  c.channel.onopen = () => tellState(c);
  c.channel.onmessage = ({ data }) => {
    if (call !== c) return;
    const message = JSON.parse(data);
    if (message.bye) end("The call has ended", { tell: false });
    else set({ remote: { muted: Boolean(message.muted), picture: String(message.picture) } });
  };
  return pc;
}

function connectionChanged(c) {
  const { connectionState } = c.pc;
  clearTimeout(c.lostTimer);
  if (connectionState === "connected") {
    set({ status: "active", startedAt: state.startedAt ?? Date.now(), note: state.note === "Reconnecting..." ? "" : state.note });
  } else if (connectionState === "disconnected") {
    set({ note: "Reconnecting..." });
    c.lostTimer = later(c, LOST_MS, () => end("The connection was lost"));
  } else if (connectionState === "failed") {
    end(state.startedAt ? "The connection was lost" : "No direct connection. Are both computers in the same network?");
  }
}

function tellState(c) {
  if (c.channel?.readyState === "open") c.channel.send(JSON.stringify({ muted: state.muted, picture: state.picture }));
}

async function useRemote(c, description) {
  await c.pc.setRemoteDescription(description);
  for (const candidate of c.earlyIce.splice(0)) await c.pc.addIceCandidate(candidate);
}

// ---- calling -------------------------------------------------------------------

export async function startCall(peer, video) {
  if (busy()) return;
  const c = newCall({ id: crypto.randomUUID(), peer, outgoing: true, video });
  clearEnd();
  set({ ...idle, status: "calling", peer, video });
  later(c, RING_MS, () => end(`${peer.username} did not answer`));
  try {
    const tracks = await openDevices(c);
    if (!tracks) return;
    const pc = createConnection(c);
    c.lines = ["audio", "video"].map((kind) => pc.addTransceiver(tracks[kind] ?? kind, { direction: "sendrecv" }));
    await pc.setLocalDescription(await pc.createOffer());
    if (call !== c) return;
    c.offered = true;
    const answer = await signal(c, "offer", { sdp: pc.localDescription.sdp, video });
    c.known = Boolean(answer);
    // Their answer can be faster than the server's reply to our offer.
    if (call !== c || !answer || state.status !== "calling") return;
    startRinging("outgoing");
    if (!answer.online) set({ note: `${peer.username} is offline right now. ${state.note}`.trim() });
  } catch (err) {
    if (call === c) end(`The call failed: ${err.message}`);
  }
}

export async function acceptCall(video = state.video) {
  const c = call;
  if (state.status !== "ringing") return;
  stopRinging();
  c.video = video;
  for (const timer of c.timers) clearTimeout(timer);
  set({ status: "connecting", video });
  later(c, CONNECT_MS, () => state.status === "connecting" && end("No direct connection. Are both computers in the same network?"));
  try {
    const tracks = await openDevices(c);
    if (!tracks) return;
    const pc = createConnection(c);
    await useRemote(c, { type: "offer", sdp: c.offer.sdp });
    c.lines = pc.getTransceivers();
    for (const [i, kind] of ["audio", "video"].entries()) {
      c.lines[i].direction = "sendrecv";
      await c.lines[i].sender.replaceTrack(tracks[kind]);
    }
    await pc.setLocalDescription(await pc.createAnswer());
    if (call === c) signal(c, "answer", { sdp: pc.localDescription.sdp });
  } catch (err) {
    if (call === c) end(`The call failed: ${err.message}`);
  }
}

export function declineCall() {
  if (state.status !== "ringing") return;
  signal(call, "decline");
  end("", { tell: false });
}

// Resolves when the server knows about it.
export const hangUp = () => (busy() ? end("") : Promise.resolve());

// tell: the other side does not know yet that the call is over.
function end(note, { tell = true } = {}) {
  const c = call;
  if (!c) return Promise.resolve();
  call = null;
  const reports = [];
  stopRinging();
  for (const timer of c.timers) clearTimeout(timer);
  if (tell) {
    // Directly if possible, which is faster; the signal also reaches a phone that still rings.
    if (c.channel?.readyState === "open") c.channel.send('{"bye":true}');
    // It does not wait for other signals, because the window may be closing. Only
    // an offer that is still on its way must arrive first.
    reports.push(c.known ? sendSignal(c.chat, c.id, "hangup").catch(() => {}) : signal(c, "hangup"));
  }
  if (c.outgoing && c.offered) {
    const seconds = state.startedAt ? Math.round((Date.now() - state.startedAt) / 1000) : null;
    reports.push(logCall(c.chat, c.id, c.video, seconds).catch(() => {}));
  }
  state.localStream?.getTracks().forEach((track) => track.stop());
  setTimeout(() => c.pc?.close(), 200); // lets "bye" leave first
  if (note) {
    set({ ...idle, status: "ended", peer: c.peer, note });
    endTimer = setTimeout(() => state.status === "ended" && set(idle), SHOW_END_MS);
  } else set(idle);
  return Promise.all(reports);
}

let endTimer;
const clearEnd = () => clearTimeout(endTimer);

// ---- buttons during a call ---------------------------------------------------------

export async function toggleMute() {
  const c = call;
  if (!c?.lines) return;
  let track = state.localStream.getAudioTracks()[0];
  if (!track) {
    const opened = await openDevice("audio"); // maybe it was plugged in meanwhile
    if (call !== c || !opened.track) {
      opened.track?.stop();
      return call === c && set({ note: opened.problem });
    }
    track = opened.track;
    state.localStream.addTrack(track);
    await c.lines[0].sender.replaceTrack(track);
    track.enabled = false;
  }
  track.enabled = state.muted;
  set({ muted: !state.muted, note: "" });
  tellState(c);
}

async function showPicture(c, picture, track) {
  state.localStream.getVideoTracks().forEach((old) => {
    old.stop();
    state.localStream.removeTrack(old);
  });
  await c.lines[1].sender.replaceTrack(track);
  if (call !== c) return track?.stop();
  if (track) state.localStream.addTrack(track);
  // A new stream object, so the preview notices the change.
  set({ picture, localStream: new MediaStream(state.localStream.getTracks()), note: "" });
  tellState(c);
}

export async function toggleCamera() {
  const c = call;
  if (!c?.lines) return;
  if (state.picture === "camera") return showPicture(c, "none", null);
  const { track, problem } = await openDevice("video");
  if (call !== c) return track?.stop();
  if (!track) return set({ note: problem });
  await showPicture(c, "camera", track);
}

async function stopSharing(c) {
  await showPicture(c, "none", null);
  if (call === c && c.cameraBefore) await toggleCamera();
}

// sourceId: a screen or window from window.desktop.screens(); null = stop sharing.
export async function shareScreen(sourceId) {
  const c = call;
  if (!c?.lines) return;
  if (!sourceId) return stopSharing(c);
  try {
    await window.desktop.chooseScreen(sourceId);
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 15 } } });
    const [track] = stream.getVideoTracks();
    if (call !== c) return track.stop();
    track.contentHint = "detail"; // sharp text is more important than smooth movement
    track.onended = () => call === c && state.picture === "screen" && stopSharing(c); // window closed
    c.cameraBefore = state.picture === "camera";
    await showPicture(c, "screen", track);
  } catch {
    if (call === c) set({ note: "This screen cannot be shared." });
  }
}

// ---- signals from the other side ------------------------------------------------------

const handled = new Set(); // after a reconnect the server repeats the last signals

async function receive({ id, call_id: callId, kind, data, from }) {
  if (handled.has(id)) return;
  handled.add(id);
  const myId = getCurrentUser()?.id;
  const c = call;

  if (from.id === myId) {
    // My own account in another window answered or declined this call.
    if (c?.id === callId && state.status === "ringing") end("", { tell: false });
    return;
  }
  if (kind === "offer") {
    if (c && c.id === callId) return;
    if (busy()) {
      const calledEachOther = state.status === "calling" && c.peer.id === from.id;
      if (!calledEachOther) return sendSignal(`u${from.id}`, callId, "busy").catch(() => {});
      if (myId < from.id) return; // my call wins, the other side accepts it
      const { video } = c;
      c.outgoing = false; // nothing to log: the other call is the real one
      end("", { tell: false });
      ring({ callId, from, data });
      return acceptCall(video);
    }
    clearEnd();
    ring({ callId, from, data });
    startRinging("incoming");
    window.desktop?.notify({
      title: from.username, text: data.video ? "Incoming video call" : "Incoming voice call", chat: `u${from.id}`, urgent: true,
    });
    return;
  }
  if (c?.id !== callId || from.id !== c.peer.id) return;
  if (kind === "ice") {
    if (c.pc?.remoteDescription) await c.pc.addIceCandidate(data);
    else c.earlyIce.push(data);
  } else if (kind === "answer" && state.status === "calling") {
    stopRinging();
    for (const timer of c.timers) clearTimeout(timer);
    set({ status: "connecting", note: state.note.replace(/^.* is offline right now\. ?/, "") });
    later(c, CONNECT_MS, () => state.status === "connecting" && end("No direct connection. Are both computers in the same network?"));
    await useRemote(c, { type: "answer", sdp: data.sdp });
  } else if (kind === "busy") {
    end(`${c.peer.username} is in another call`); // the hangup stops their other devices
  } else if (kind === "decline") {
    end(`${c.peer.username} declined the call`, { tell: false });
  } else if (kind === "hangup") {
    end("The call has ended", { tell: false });
  }
}

function ring({ callId, from, data }) {
  const c = newCall({ id: callId, peer: from, outgoing: false, video: Boolean(data.video) });
  c.offer = data;
  set({ ...idle, status: "ringing", peer: from, video: c.video });
  later(c, RING_MS + 5_000, () => end(`Missed call from ${from.username}`, { tell: false }));
}

// One signal after the other, because every step is asynchronous.
let receiving = Promise.resolve();
onSignal((event) => {
  receiving = receiving.then(() => receive(event)).catch((err) => console.error("call signal:", err.message));
});

globalThis.window?.addEventListener?.("beforeunload", () => hangUp());
