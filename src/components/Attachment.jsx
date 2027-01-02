import { useState, useEffect } from "react";
import { fileUrl, formatSize, isSmall, kindOf, openFile, saveFile } from "../files";

// A recorded voice message does not say how long it is until the browser has
// looked at its end. Without this, the player shows no length.
function findLength({ currentTarget: audio }) {
  if (Number.isFinite(audio.duration)) return;
  audio.addEventListener("timeupdate", () => (audio.currentTime = 0), { once: true });
  audio.currentTime = 1e7;
}

// Attachment - a file inside a message bubble. Pictures, sound and video are
// shown, every other file is a small card. file = { id, name, size } from the API.
function Attachment({ file }) {
  const kind = kindOf(file);
  const [wanted, setWanted] = useState(kind !== "video" && isSmall(file)); // videos only after a click
  const [url, setUrl] = useState(null);
  const [open, setOpen] = useState(false); // picture in full size
  const [note, setNote] = useState("");
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    if (kind === "other" || !wanted) return;
    let current = null;
    let cancelled = false;
    fileUrl(file)
      .then((created) => {
        if (cancelled) return URL.revokeObjectURL(created);
        current = created;
        setUrl(created);
      })
      .catch((err) => {
        if (cancelled) return;
        setNote(err.message);
        setWanted(false); // offers to try again
      });
    return () => {
      cancelled = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [file.id, wanted]);

  useEffect(() => {
    if (!open) return;
    const close = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const save = async () => {
    setNote("Downloading...");
    try {
      setNote((await saveFile(file)) ? "Saved" : "");
    } catch (err) {
      setNote(err.message);
    }
  };
  const openOutside = async () => {
    setNote("Opening...");
    try {
      await openFile(file);
      setNote("");
    } catch (err) {
      setNote(err.message);
    }
  };
  const failed = () => {
    setBroken(true);
    setNote("This file cannot be shown here");
  };

  const shown = kind !== "other" && wanted && !broken;
  return (
    <div>
      {shown && kind === "image" && (
        // The height is fixed, so the chat does not jump when the picture arrives.
        <div style={{ height: "200px", minWidth: "120px", marginBottom: "8px" }}>
          {url && (
            <img
              src={url}
              alt={file.name}
              onClick={() => setOpen(true)}
              onError={failed}
              style={{ height: "100%", maxWidth: "100%", objectFit: "contain", borderRadius: "8px", cursor: "zoom-in" }}
            />
          )}
        </div>
      )}
      {shown && kind === "audio" && (
        <div style={{ height: "40px", width: "290px", maxWidth: "100%", marginBottom: "8px" }}>
          {url && <audio controls src={url} onLoadedMetadata={findLength} onError={failed} style={{ width: "100%", height: "40px" }} />}
        </div>
      )}
      {shown && kind === "video" && (
        <div style={{ height: "220px", minWidth: "min(260px, 100%)", marginBottom: "8px" }}>
          {url && <video controls autoPlay src={url} onError={failed} style={{ height: "100%", maxWidth: "100%", borderRadius: "8px" }} />}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        {!shown && <span style={{ fontSize: "24px" }}>{kind === "video" ? "🎬" : kind === "audio" ? "🎵" : "📄"}</span>}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="truncate" title={file.name} style={{ fontWeight: "600", fontSize: "13px" }}>{file.name}</div>
          <div style={{ fontSize: "11px", opacity: 0.85 }}>{formatSize(file.size)}{note && ` · ${note}`}</div>
          <div style={{ display: "flex", gap: "12px", marginTop: "3px" }}>
            {kind !== "other" && !wanted && !broken && (
              <button className="link-button" onClick={() => { setNote(""); setWanted(true); }}>
                {kind === "image" ? "Show" : "Play"}
              </button>
            )}
            {kind === "other" && window.desktop && <button className="link-button" onClick={openOutside}>Open</button>}
            <button className="link-button" onClick={save}>Save</button>
          </div>
        </div>
      </div>

      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 30,
            backgroundColor: "rgba(0,0,0,0.85)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "zoom-out",
          }}
        >
          <img src={url} alt={file.name} style={{ maxWidth: "92%", maxHeight: "92%", objectFit: "contain" }} />
        </div>
      )}
    </div>
  );
}

export default Attachment;
