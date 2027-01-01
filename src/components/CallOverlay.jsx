import { useEffect, useRef, useState } from "react";
import Avatar from "./Avatar";
import Button from "./Button";
import Dialog from "./Dialog";
import { IconButton } from "./Icon";
import { acceptCall, declineCall, hangUp, shareScreen, toggleCamera, toggleMute, useCall } from "../call";
import { useStore } from "../store";
import { formatSeconds } from "../utils";

// CallOverlay - everything one sees of a call. It is above all pages, so a call
// goes on while the user opens another chat or Settings.
function CallOverlay() {
  const call = useCall();
  const { users } = useStore();
  if (call.status === "idle") return null;
  const peer = users.find((u) => u.id === call.peer.id) ?? call.peer; // with photo, if known

  if (call.status === "ended") return <Toast>{call.note}</Toast>;
  if (call.status === "ringing") return <Incoming call={call} peer={peer} />;
  return <CallWindow call={call} peer={peer} />;
}

function Toast({ children }) {
  return (
    <div
      role="status"
      style={{
        position: "fixed", top: "18px", left: "50%", transform: "translateX(-50%)", zIndex: 40,
        backgroundColor: "#1c2333", color: "white", border: "1px solid #2a3448", borderRadius: "10px", padding: "12px 20px", fontSize: "14px",
      }}
    >
      {children}
    </div>
  );
}

function Incoming({ call, peer }) {
  return (
    <div
      role="alertdialog"
      aria-label="Incoming call"
      style={{ position: "fixed", inset: 0, zIndex: 40, backgroundColor: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <div
        style={{
          backgroundColor: "var(--bg-main)", border: "1px solid var(--border-color)", borderRadius: "18px", padding: "30px 40px",
          display: "flex", flexDirection: "column", alignItems: "center", gap: "14px", minWidth: "320px",
        }}
      >
        <Avatar user={peer} size={84} />
        <div className="truncate" style={{ fontSize: "20px", fontWeight: "700", maxWidth: "360px" }}>{peer.username}</div>
        <div className="hint" style={{ fontSize: "14px" }}>Incoming {call.video ? "video" : "voice"} call</div>
        <div style={{ display: "flex", gap: "12px", marginTop: "8px" }}>
          <Button onClick={declineCall} style={{ backgroundColor: "#dc2626" }}>Decline</Button>
          <Button onClick={() => acceptCall()} style={{ backgroundColor: "#15803d" }}>Accept</Button>
        </div>
        {call.video && (
          <button className="link-button" style={{ color: "var(--text-gray)" }} onClick={() => acceptCall(false)}>Accept without my camera</button>
        )}
      </div>
    </div>
  );
}

const STATUS = { calling: "Calling...", connecting: "Connecting..." };

function CallWindow({ call, peer }) {
  const [small, setSmall] = useState(false);
  const [picking, setPicking] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const active = call.status === "active";
  const remotePicture = active && call.remote.picture !== "none";
  const subtitle = active ? formatSeconds(Math.max(0, now - call.startedAt) / 1000) : STATUS[call.status];

  const round = (background) => ({
    width: small ? "34px" : "50px", height: small ? "34px" : "50px", borderRadius: "50%", backgroundColor: background, color: "white",
  });
  const normal = "rgba(255,255,255,0.16)";
  const on = "#ea580c";

  return (
    <div
      aria-label="Call"
      style={{
        position: "fixed", zIndex: 35, backgroundColor: "#0b0d12", color: "white", display: "flex", flexDirection: "column", overflow: "hidden",
        ...(small
          ? { right: "18px", bottom: "110px", width: "300px", height: "230px", borderRadius: "14px", border: "1px solid #2a3448", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }
          : { inset: 0 }),
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: small ? "6px 10px" : "14px 20px" }}>
        <div style={{ minWidth: 0 }}>
          <span className="truncate" style={{ fontWeight: "700" }}>{peer.username}</span>{" "}
          <span style={{ color: "#8b98b5", fontSize: "13px" }}>{subtitle}{active && call.remote.muted && " · microphone off"}</span>
        </div>
        <IconButton name={small ? "grow" : "shrink"} label={small ? "Full window" : "Small window, to keep chatting"} size={16} onClick={() => setSmall(!small)} style={{ color: "white" }} />
      </div>

      <div style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Audio stream={call.remoteSound} />
        <Video stream={call.remoteStream} muted label="Their picture" style={{ width: "100%", height: "100%", objectFit: "contain", opacity: remotePicture ? 1 : 0 }} />
        {!remotePicture && (
          <div style={{ position: "absolute" }}>
            <Avatar user={peer} size={small ? 64 : 130} />
          </div>
        )}
        {call.picture !== "none" && !small && (
          <Video
            stream={call.localStream}
            muted
            label="My picture"
            style={{
              position: "absolute", right: "20px", bottom: "12px", width: "220px", height: "136px", objectFit: "cover", borderRadius: "10px",
              border: "2px solid #2a3448", backgroundColor: "#000", transform: call.picture === "camera" ? "scaleX(-1)" : "none",
            }}
          />
        )}
      </div>

      {call.note && <div style={{ textAlign: "center", padding: "6px 12px", fontSize: "13px", color: "#fbbf24" }}>{call.note}</div>}

      <div style={{ display: "flex", justifyContent: "center", gap: small ? "8px" : "14px", padding: small ? "8px" : "16px 20px 24px" }}>
        <IconButton name={call.muted ? "micOff" : "mic"} label={call.muted ? "Turn my microphone on" : "Turn my microphone off"} size={small ? 16 : 22} onClick={toggleMute} style={round(call.muted ? on : normal)} />
        <IconButton name={call.picture === "camera" ? "video" : "videoOff"} label={call.picture === "camera" ? "Turn my camera off" : "Turn my camera on"} size={small ? 16 : 22} onClick={toggleCamera} style={round(call.picture === "camera" ? on : normal)} />
        <IconButton name="screen" label={call.picture === "screen" ? "Stop sharing my screen" : "Share my screen"} size={small ? 16 : 22} disabled={!active} onClick={() => (call.picture === "screen" ? shareScreen(null) : setPicking(true))} style={round(call.picture === "screen" ? on : normal)} />
        <IconButton name="close" label="Hang up" size={small ? 16 : 22} onClick={hangUp} style={round("#dc2626")} />
      </div>

      {picking && <ScreenPicker onClose={() => setPicking(false)} onPick={(id) => { setPicking(false); shareScreen(id); }} />}
    </div>
  );
}

// srcObject cannot be given as an ordinary attribute.
function Video({ stream, muted = false, label, style }) {
  const element = useRef(null);
  useEffect(() => {
    element.current.srcObject = stream;
  }, [stream]);
  return <video ref={element} autoPlay playsInline muted={muted} aria-label={label} style={style} />;
}

function Audio({ stream }) {
  const element = useRef(null);
  useEffect(() => {
    element.current.srcObject = stream;
  }, [stream]);
  return <audio ref={element} autoPlay aria-label="Their sound" />;
}

function ScreenPicker({ onPick, onClose }) {
  const [screens, setScreens] = useState(null);
  useEffect(() => {
    window.desktop.screens().then(setScreens, () => setScreens([]));
  }, []);
  return (
    <Dialog title="What do you want to share?" onClose={onClose} width={720}>
      {!screens && <p className="hint">Loading...</p>}
      {screens?.length === 0 && <p className="hint">No screen was found.</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "10px", overflowY: "auto" }}>
        {screens?.map(({ id, name, picture }) => (
          <button
            key={id}
            onClick={() => onPick(id)}
            title={name}
            style={{ minWidth: 0, background: "var(--bg-card)", color: "var(--text-white)", border: "1px solid var(--border-color)", borderRadius: "10px", padding: "8px", cursor: "pointer" }}
          >
            <img src={picture} alt="" style={{ width: "100%", height: "100px", objectFit: "contain" }} />
            <div className="truncate" style={{ fontSize: "12px", marginTop: "6px" }}>{name}</div>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

export default CallOverlay;
