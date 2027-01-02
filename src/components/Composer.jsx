import { useEffect, useRef, useState } from "react";
import EmojiPicker from "./EmojiPicker";
import { IconButton } from "./Icon";
import { fileTime } from "../files";
import { formatSeconds } from "../utils";

const MAX_RECORDING_S = 300;

// Composer - the message box. mode is null, { reply: message } or { edit: message }.
// draft is the text that was left here before; onDraft(text) is told about every change.
function Composer({ name, draft, onDraft, mode, onCancelMode, onSend, onFiles, onTyping, onError, uploading }) {
  const [text, setText] = useState(draft);
  const editing = useRef(false);
  const [emoji, setEmoji] = useState(false);
  const [recording, setRecording] = useState(false);
  const input = useRef(null);
  const picker = useRef(null);
  const canAttach = !mode?.edit; // several files wait for each other

  useEffect(() => {
    if (mode?.edit) setText(mode.edit.content);
    else if (editing.current) setText(draft); // the edit is over: back to what was being written
    editing.current = Boolean(mode?.edit);
    input.current?.focus();
  }, [mode]);

  // The box grows with the text, up to about six lines.
  useEffect(() => {
    if (!input.current) return;
    input.current.style.height = "auto";
    input.current.style.height = `${Math.min(input.current.scrollHeight, 130)}px`;
  }, [text, recording]);

  const write = (value) => {
    setText(value);
    if (!mode?.edit) onDraft(value);
  };
  const send = () => {
    if (!text.trim() || !onSend(text.trim())) return; // not accepted, e.g. too long: the text stays
    if (!mode?.edit) write("");
  };
  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === "Escape" && mode) onCancelMode();
  };
  const addEmoji = (symbol) => {
    const at = input.current?.selectionStart ?? text.length;
    write(text.slice(0, at) + symbol + text.slice(input.current?.selectionEnd ?? at));
    setEmoji(false);
    input.current?.focus();
  };

  return (
    <div style={{ padding: "12px 20px 16px", borderTop: "1px solid var(--border-color)" }}>
      {mode && (
        <div className="hint" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
          <span className="truncate">
            {mode.edit ? "Editing your message" : <>Reply to <strong>{mode.reply.sender.username}</strong>: {mode.reply.content}</>}
          </span>
          <IconButton name="close" label="Cancel" size={14} onClick={onCancelMode} />
        </div>
      )}
      <div
        style={{
          position: "relative",
          display: "flex",
          alignItems: "flex-end",
          gap: "4px",
          backgroundColor: "var(--bg-card)",
          border: "1px solid var(--border-color)",
          borderRadius: "12px",
          padding: "7px 10px",
        }}
      >
        {recording ? (
          <Recorder onDone={(file) => { setRecording(false); if (file) onFiles([file]); }} onError={onError} />
        ) : (
          <>
            {window.desktop && (
              <>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    onFiles([...e.target.files]);
                    e.target.value = ""; // so the same file can be chosen again
                  }}
                />
                <IconButton name="clip" label="Attach a file (up to 25 MB)" disabled={!canAttach} onClick={() => picker.current.click()} />
              </>
            )}
            <IconButton name="smile" label="Emoji" onClick={() => setEmoji(!emoji)} />
            {emoji && <EmojiPicker onPick={addEmoji} onClose={() => setEmoji(false)} style={{ bottom: "52px", left: 0 }} />}
            <textarea
              ref={input}
              rows={1}
              value={text}
              aria-label="Message"
              placeholder={`Message ${name}...`}
              onChange={(e) => {
                write(e.target.value);
                if (!mode?.edit) onTyping(Boolean(e.target.value.trim()));
              }}
              onKeyDown={handleKeyDown}
              onPaste={(e) => {
                // A copied picture or file; copied text is pasted as usual.
                if (!canAttach || !e.clipboardData.files.length) return;
                e.preventDefault();
                onFiles([...e.clipboardData.files]);
              }}
              style={{
                flex: 1,
                minWidth: 0,
                background: "none",
                border: "none",
                outline: "none",
                resize: "none",
                color: "var(--text-white)",
                fontSize: "14px",
                lineHeight: "20px",
                padding: "6px 4px",
              }}
            />
            {window.desktop && !text && (
              <IconButton name="mic" label="Record a voice message" disabled={!canAttach} onClick={() => setRecording(true)} />
            )}
            <button
              onClick={send}
              disabled={!text.trim()}
              style={{
                backgroundColor: "var(--orange)",
                border: "none",
                borderRadius: "8px",
                color: "white",
                padding: "8px 14px",
                cursor: "pointer",
                fontWeight: "600",
                fontSize: "13px",
                opacity: text.trim() ? 1 : 0.5,
              }}
            >
              {mode?.edit ? "Save" : "Send"}
            </button>
          </>
        )}
      </div>
      <p className="hint truncate" style={{ fontSize: "11px", margin: "6px 4px 0" }}>
        {uploading ? `Sending ${uploading}...` : "Enter sends, Shift+Enter starts a new line. Files can be pasted or dropped here."}
      </p>
    </div>
  );
}

// Recorder - records from the moment it appears. onDone(file), or null if cancelled.
function Recorder({ onDone, onError }) {
  const [seconds, setSeconds] = useState(null); // null while the microphone is opening
  const recorder = useRef(null);
  const send = useRef(false);

  useEffect(() => {
    let stream = null;
    let timer = null;
    let gone = false;
    navigator.mediaDevices.getUserMedia({ audio: true }).then((opened) => {
      if (gone) return opened.getTracks().forEach((track) => track.stop());
      stream = opened;
      const parts = [];
      const startedAt = Date.now();
      recorder.current = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
      recorder.current.ondataavailable = ({ data }) => parts.push(data);
      recorder.current.onstop = () => {
        if (!gone) onDone(send.current ? new File(parts, `Voice message ${fileTime()}.weba`) : null);
      };
      recorder.current.start();
      setSeconds(0);
      timer = setInterval(() => {
        const passed = (Date.now() - startedAt) / 1000;
        setSeconds(passed);
        if (passed >= MAX_RECORDING_S) finish(true);
      }, 250);
    }).catch(() => {
      if (gone) return;
      onError("Cannot record: no microphone, or Windows does not allow it.");
      onDone(null);
    });
    return () => {
      gone = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const finish = (wanted) => {
    send.current = wanted;
    if (recorder.current?.state === "recording") recorder.current.stop();
    else if (!recorder.current) onDone(null);
  };

  return (
    <>
      <span style={{ color: "var(--red)", padding: "8px 6px" }}>●</span>
      <span style={{ flex: 1, padding: "8px 4px", fontSize: "14px" }}>
        {seconds === null ? "Opening the microphone..." : `Recording ${formatSeconds(seconds)}`}
      </span>
      <button className="link-button" onClick={() => finish(false)} style={{ padding: "9px", color: "var(--text-gray)" }}>Cancel</button>
      <button
        onClick={() => finish(true)}
        disabled={seconds === null}
        style={{ backgroundColor: "var(--orange)", border: "none", borderRadius: "8px", color: "white", padding: "8px 14px", cursor: "pointer", fontWeight: "600" }}
      >
        Send
      </button>
    </>
  );
}

export default Composer;
