import { useState, useEffect } from "react";
import { clearOutbox } from "../outbox";

const linkStyle = {
  background: "none",
  border: "none",
  color: "var(--orange)",
  cursor: "pointer",
  fontSize: "12px",
  padding: 0,
};

// ServerAddress - small line under the login and register forms that shows which
// server is used. Only in the desktop app; a browser has no window.ucp.
// onChanged: called after another address was saved.
function ServerAddress({ onChanged }) {
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState(null); // text while editing, otherwise null
  const [error, setError] = useState("");

  useEffect(() => {
    window.ucp?.getSettings().then(setSettings);
  }, []);
  if (!settings) return null;

  const save = async () => {
    const result = await window.ucp.setHost(draft);
    if (result.error) return setError(result.error);
    // On another server the same user ids belong to other people.
    if (result.settings.host !== settings.host) clearOutbox();
    setSettings(result.settings);
    setDraft(null);
    setError("");
    if (result.settings.host !== settings.host) onChanged?.();
  };

  const forget = async () => setSettings(await window.ucp.forgetServer());

  return (
    <div style={{ fontSize: "12px", color: "var(--text-gray)", textAlign: "center", marginTop: "12px" }}>
      {draft === null ? (
        <>
          Server: {settings.host}{" "}
          <button style={linkStyle} onClick={() => setDraft(settings.host)}>Change</button>
          {(settings.certificate || settings.serverKey) && (
            <>
              {" · "}
              <button style={linkStyle} onClick={forget} title="Only if the server was reinstalled">
                Forget its identity
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <input
            aria-label="Server address"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            style={{
              background: "var(--bg-input)",
              border: "1px solid var(--border-color)",
              borderRadius: "6px",
              color: "var(--text-white)",
              padding: "6px 8px",
              marginRight: "8px",
            }}
          />
          <button style={linkStyle} onClick={save}>Save</button>
          {error && <div style={{ color: "var(--red)", marginTop: "4px" }}>{error}</div>}
        </>
      )}
    </div>
  );
}

export default ServerAddress;
