import { useState, useEffect, useRef } from "react";
import Logo from "../components/Logo";
import Avatar from "../components/Avatar";
import Button from "../components/Button";
import ServerAddress from "../components/ServerAddress";
import { changeEmail, changePassword, clearSession, getCurrentUser, getToken, logout, setPhoto, setStatus } from "../api";
import { hangUp } from "../call";
import { makePhoto } from "../files";
import { connectionBack } from "../outbox";
import { refresh, useStore } from "../store";
import { getTheme, setTheme } from "../theme";

// SettingsPage - Screen 6 - Profile settings
function SettingsPage({ navigate }) {
  const store = useStore();
  const me = store.me ?? getCurrentUser();

  // POST /api/logout/ deletes the Session row server-side, then api.js clears
  // the token locally. Either way we end up on the landing page.
  const handleSignOut = async () => {
    // The other side should stop ringing, but nobody has to wait long for that.
    await Promise.race([hangUp(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    try {
      await logout();
    } catch {
      // server unreachable or token expired: signed out on this device anyway
    } finally {
      navigate("landing");
    }
  };
  // Real values from the UCP client in the Electron main process
  const [ucp, setUcp] = useState(null);
  const [theme, setThemeState] = useState(getTheme);
  useEffect(() => {
    window.ucp?.getSettings().then(setUcp);
  }, []);

  const forgetServer = async () => {
    setUcp(await window.ucp.forgetServer());
    window.live.start(getToken()); // forgetting closes all connections
  };

  // The sign-in belongs to the old address and must not be sent to another server.
  const signInAgain = () => {
    clearSession();
    navigate("login");
  };

  const changeTheme = (name) => {
    setTheme(name);
    setThemeState(name);
  };

  const changeLossRate = async (rate) => {
    setUcp(await window.ucp.setLossRate(rate));
    if (rate < 1) connectionBack();
  };

  const pageStyle = {
    display: "flex",
    height: "100vh",
    backgroundColor: "var(--bg-main)",
  };

  // Left navigation sidebar
  const sidebarStyle = {
    width: "210px",
    backgroundColor: "var(--bg-sidebar)",
    borderRight: "1px solid var(--border-color)",
    display: "flex",
    flexDirection: "column",
    padding: "20px 0",
    flexShrink: 0,
  };

  // Right main content area
  const mainStyle = {
    flex: 1,
    overflowY: "auto",
    padding: "30px 40px",
  };

  return (
    <div style={pageStyle}>
      {/* LEFT SIDEBAR NAV */}
      <div style={sidebarStyle}>
        {/* Logo at top */}
        <div style={{ padding: "4px 18px 18px", borderBottom: "1px solid var(--border-color)" }}>
          <Logo size="small" />
        </div>

        {/* Sign out button at the bottom */}
        <div style={{ marginTop: "auto", padding: "16px 18px", borderTop: "1px solid var(--border-color)" }}>
          <div
            onClick={handleSignOut}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              color: "var(--red)",
              cursor: "pointer",
              fontSize: "14px",
              fontWeight: "500",
              padding: "6px 0",
            }}
          >
            Sign out
          </div>
        </div>
      </div>

      {/* RIGHT CONTENT */}
      <div style={mainStyle}>
        <h1 style={{ fontSize: "22px", fontWeight: "700", marginBottom: "24px" }}>
          Profile settings
        </h1>

        {/* Profile card */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            borderRadius: "12px",
            padding: "20px 24px",
            display: "flex",
            alignItems: "center",
            gap: "18px",
            border: "1px solid var(--border-color)",
            marginBottom: "20px",
          }}
        >
          {/* Avatar */}
          <div style={{ position: "relative" }}>
            <Avatar user={me} size={62} />
          </div>

          {/* Name and id */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="truncate" style={{ fontWeight: "700", fontSize: "18px" }}>{me.username}</div>
            <div style={{ color: "var(--text-gray)", fontSize: "14px", marginTop: "2px" }}>
              User ID {me.id}
            </div>
          </div>

          <Button
            variant="secondary"
            style={{ padding: "9px 20px", fontSize: "13px" }}
            onClick={() => navigate("chat")}
          >
            ← Back to chat
          </Button>
        </div>

        <ProfileSection me={me} loaded={store.loaded} />
        <PasswordSection />
        {store.loaded && <EmailSection email={store.me?.email} />}

        {/* PROTOCOL section */}
        <SettingsSectionCard title="PROTOCOL (UCP)">
          {ucp ? (
            <>
              <SettingsTextRow title="Server" value={`${ucp.server} (UDP)`} />
              <SettingsTextRow
                title="Encryption of sent messages (UCP)"
                value={ucp.connected ? "AES-256-GCM, connected" : "AES-256-GCM, starts with the first message"}
              />
              <SettingsTextRow
                title="Server key"
                value={
                  ucp.serverKey ? (
                    <>
                      {ucp.serverKey}{" "}
                      <button
                        onClick={forgetServer}
                        title="Only if the server was reinstalled"
                        style={{
                          background: "none",
                          border: "1px solid var(--border-color)",
                          borderRadius: "6px",
                          color: "var(--text-light)",
                          cursor: "pointer",
                          padding: "3px 8px",
                          marginLeft: "6px",
                        }}
                      >
                        Forget
                      </button>
                    </>
                  ) : (
                    "Not seen yet"
                  )
                }
              />
              <SettingsTextRow
                title="Sign-in, files and received messages"
                value={ucp.certificate ? `HTTPS, certificate ${ucp.certificate}` : "HTTPS"}
              />
              <SettingsTextRow
                title="Server address, e.g. on another network"
                value={<ServerAddress onChanged={signInAgain} />}
              />
              <SettingsTextRow title="Calls" value="WebRTC (DTLS-SRTP), directly between the two computers" />
              <SettingsTextRow title="Retransmit timeout" value={`${ucp.timeoutMs / 1000} s, doubled for every retry`} />
              <SettingsTextRow title="Max retries" value={ucp.maxRetries} />
              <SettingsTextRow
                title="Simulated packet loss"
                value={
                  <select
                    aria-label="Simulated packet loss"
                    value={ucp.lossRate}
                    onChange={(e) => changeLossRate(Number(e.target.value))}
                  >
                    {[0, 0.05, 0.1, 0.2, 0.3, 0.5, 1].map((rate) => (
                      <option key={rate} value={rate}>{Math.round(rate * 100)}%</option>
                    ))}
                  </select>
                }
                isLast={true}
              />
            </>
          ) : (
            <SettingsTextRow title="UCP" value="Only in the desktop app" isLast={true} />
          )}
        </SettingsSectionCard>

        <SettingsSectionCard title="APPEARANCE">
          <SettingsTextRow
            title="Colors"
            value={
              <select aria-label="Colors" value={theme} onChange={(e) => changeTheme(e.target.value)}>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            }
            isLast={true}
          />
        </SettingsSectionCard>
      </div>
    </div>
  );
}

// ProfileSection - what other people see: photo and status
function ProfileSection({ me, loaded }) {
  const picker = useRef(null);
  const [status, setStatusText] = useState(null); // null = not changed
  const [note, setNote] = useState("");

  const run = async (action, done) => {
    setNote("");
    try {
      await action();
      await refresh();
      setNote(done);
    } catch (err) {
      setNote(err.message);
    }
  };
  const choosePhoto = (file) =>
    run(async () => {
      const bytes = await makePhoto(file).catch(() => {
        throw new Error("This file is not a picture that can be used.");
      });
      await setPhoto(bytes);
    }, "Photo saved");

  return (
    <SettingsSectionCard title="PROFILE">
      <SettingsTextRow
        title="Photo"
        value={
          <span style={{ display: "flex", gap: "14px" }}>
            <input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Photo file"
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files[0]) choosePhoto(e.target.files[0]);
                e.target.value = "";
              }}
            />
            {window.desktop && <button className="link-button" onClick={() => picker.current.click()}>Choose</button>}
            {me.photo > 0 && <button className="link-button" onClick={() => run(() => setPhoto(null), "Photo removed")}>Remove</button>}
          </span>
        }
      />
      <SettingsTextRow
        title="Status"
        value={
          <span style={{ display: "flex", gap: "10px", alignItems: "center" }}>
            <input
              className="text-input"
              aria-label="Status"
              placeholder="For example: in a meeting"
              maxLength={100}
              disabled={!loaded}
              value={status ?? me.status ?? ""}
              onChange={(e) => setStatusText(e.target.value)}
              style={{ width: "280px" }}
            />
            <button className="link-button" disabled={status === null} onClick={() => run(() => setStatus(status), "Status saved").then(() => setStatusText(null))}>Save</button>
          </span>
        }
        isLast={true}
      />
      {note && <p className="hint" role="status" style={{ padding: "0 22px 14px" }}>{note}</p>}
    </SettingsSectionCard>
  );
}

function PasswordSection() {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [note, setNote] = useState("");

  const save = async () => {
    setNote("");
    try {
      await changePassword(oldPassword, newPassword);
      setOldPassword("");
      setNewPassword("");
      setNote("Password changed. Other devices are signed out.");
    } catch (err) {
      setNote(err.message);
    }
  };

  const field = (label, value, onChange) => (
    <input className="text-input" type="password" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} style={{ width: "190px" }} />
  );
  return (
    <SettingsSectionCard title="PASSWORD">
      <SettingsTextRow
        title="Change password"
        value={
          <span style={{ display: "flex", gap: "10px", alignItems: "center" }}>
            {field("Current password", oldPassword, setOldPassword)}
            {field("New password", newPassword, setNewPassword)}
            <button className="link-button" disabled={!oldPassword || !newPassword} onClick={save}>Save</button>
          </span>
        }
        isLast={true}
      />
      {note && <p className="hint" role="status" style={{ padding: "0 22px 14px" }}>{note}</p>}
    </SettingsSectionCard>
  );
}

// EmailSection - where the code for a forgotten password goes
function EmailSection({ email }) {
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");

  const save = async () => {
    setNote("");
    try {
      await changeEmail(address.trim(), password);
      setAddress("");
      setPassword("");
      setNote("Email saved");
      await refresh();
    } catch (err) {
      setNote(err.message);
    }
  };

  return (
    <SettingsSectionCard title="EMAIL">
      <SettingsTextRow title="Email for password reset" value={email || "None yet"} />
      <SettingsTextRow
        title="Change email"
        value={
          <span style={{ display: "flex", gap: "10px", alignItems: "center" }}>
            <input className="text-input" type="email" placeholder="New email" aria-label="New email" value={address} onChange={(e) => setAddress(e.target.value)} style={{ width: "190px" }} />
            <input className="text-input" type="password" placeholder="Current password" aria-label="Password for the new email" value={password} onChange={(e) => setPassword(e.target.value)} style={{ width: "190px" }} />
            <button className="link-button" aria-label="Save email" disabled={!address.trim() || !password} onClick={save}>Save</button>
          </span>
        }
        isLast={true}
      />
      {note && <p className="hint" role="status" style={{ padding: "0 22px 14px" }}>{note}</p>}
    </SettingsSectionCard>
  );
}

// SettingsSectionCard - a card that groups multiple settings rows
function SettingsSectionCard({ title, children, style = {} }) {
  return (
    <div
      style={{
        backgroundColor: "var(--bg-card)",
        borderRadius: "12px",
        border: "1px solid var(--border-color)",
        overflow: "hidden",
        marginTop: "20px",
        ...style,
      }}
    >
      {/* Section title */}
      <div
        style={{
          padding: "12px 22px",
          fontSize: "11px",
          fontWeight: "700",
          color: "var(--text-gray)",
          letterSpacing: "0.8px",
          textTransform: "uppercase",
          borderBottom: "1px solid var(--border-color)",
        }}
      >
        {title}
      </div>
      {children}
    </div>
  );
}

// SettingsTextRow - a row that just shows a label and a value (no toggle)
function SettingsTextRow({ title, value, isLast = false }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "18px 22px",
        borderBottom: isLast ? "none" : "1px solid var(--border-color)",
      }}
    >
      <div style={{ fontWeight: "500", fontSize: "15px" }}>{title}</div>
      <div style={{ fontSize: "14px", color: "var(--orange)", fontWeight: "600" }}>{value}</div>
    </div>
  );
}

export default SettingsPage;
