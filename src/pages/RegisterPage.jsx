import { useState } from "react";
import Logo from "../components/Logo";
import Button from "../components/Button";
import InputField from "../components/InputField";
import ErrorBanner from "../components/ErrorBanner";
import ServerAddress from "../components/ServerAddress";
import { register, login } from "../api";

// RegisterPage - Screen 3 - Create new account
function RegisterPage({ navigate }) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Client-side checks first (instant feedback), then the server call.
  const handleSubmit = async () => {
    if (loading) return; // Enter still works while the button is disabled
    const name = username.trim();
    if (!name) return setError("Username is required");
    if (!/^[\w.@+-]+$/.test(name)) return setError("Username may only contain letters, digits and @ . + - _");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address");
    if (password.length < 8) return setError("Password must be at least 8 characters");
    if (password !== confirmPassword) return setError("Passwords do not match");

    setError("");
    setLoading(true);
    try {
      await register(name, email.trim(), password);  // POST /api/register/
      try {
        await login(name, password);   // POST /api/login/ -> token stored
      } catch {
        return navigate("login");      // the account exists, so only signing in is left
      }
      navigate("chat");
    } catch (err) {
      setError(err.message); // e.g. "username already taken"
    } finally {
      setLoading(false);
    }
  };

  const pageStyle = {
    display: "flex",
    height: "100vh",
    backgroundColor: "var(--bg-main)",
    overflow: "hidden",
  };

  const leftStyle = {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    padding: "40px 60px",
  };

  const rightStyle = {
    flex: 1,
    backgroundColor: "var(--bg-sidebar)",
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    padding: "40px 60px",
    borderLeft: "1px solid var(--border-color)",
    gap: "20px",
  };

  return (
    <div style={pageStyle}>
      {/* LEFT SIDE - Registration Form */}
      <div style={leftStyle}>
        {/* Logo + title row */}
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "20px" }}>
          <Logo size="small" showText={false} />
          <div>
            <h2 style={{ fontSize: "20px", fontWeight: "700" }}>Create account</h2>
            <p style={{ fontSize: "13px", color: "var(--text-gray)" }}>
              Join your team on ThunderWire
            </p>
          </div>
        </div>

        <div style={{ marginBottom: "14px" }}>
          <ErrorBanner message={error} />
        </div>

        {/* Form fields */}
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <InputField
            label="USERNAME"
            type="text"
            placeholder="pick a username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
          />

          <InputField
            label="EMAIL"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          {/* Password fields side by side */}
          <div style={{ display: "flex", gap: "12px" }}>
            <InputField
              label="PASSWORD"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <InputField
              label="CONFIRM"
              type="password"
              placeholder="••••••••"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
            />
          </div>
        </div>

        {/* Create Account button */}
        <div style={{ marginTop: "20px" }}>
          <Button variant="primary" fullWidth onClick={handleSubmit} disabled={loading}>
            {loading ? "Creating account..." : "Create Account"}
          </Button>
        </div>

        {/* Sign in link */}
        <p style={{ fontSize: "13px", color: "var(--text-gray)", marginTop: "14px", textAlign: "center" }}>
          Already have an account?{" "}
          <span
            style={{ color: "var(--orange)", cursor: "pointer", fontWeight: "600" }}
            onClick={() => navigate("login")}
          >
            Sign in
          </span>
        </p>
        <ServerAddress />
      </div>

      {/* RIGHT SIDE - Getting started steps */}
      <div style={rightStyle}>
        <h2 style={{ fontSize: "22px", fontWeight: "700" }}>Getting started is simple</h2>
        <p style={{ fontSize: "14px", color: "var(--text-gray)", marginTop: "-10px" }}>
          Three steps to your first message
        </p>

        {/* Steps list */}
        <div
          style={{
            backgroundColor: "var(--bg-card)",
            borderRadius: "12px",
            overflow: "hidden",
            border: "1px solid var(--border-color)",
          }}
        >
          {[
            {
              num: 1,
              title: "Create your account",
              desc: "Username, email and a password",
              active: true,
              color: "#22c55e",
            },
            {
              num: 2,
              title: "Pick a person",
              desc: "Everyone with an account is in the list",
              active: false,
              color: "#f97316",
            },
            {
              num: 3,
              title: "Start messaging",
              desc: "✓✓ means your message is stored on the server",
              active: false,
              color: "#4b5563",
            },
          ].map((step, i) => (
            <div
              key={step.num}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "14px",
                padding: "16px 20px",
                borderBottom: i < 2 ? "1px solid var(--border-color)" : "none",
              }}
            >
              {/* Step number circle */}
              <div
                style={{
                  width: "28px",
                  height: "28px",
                  borderRadius: "50%",
                  backgroundColor: step.color,
                  color: "white",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: "700",
                  fontSize: "13px",
                  flexShrink: 0,
                }}
              >
                {step.num}
              </div>
              <div>
                <div style={{ fontWeight: "600", fontSize: "14px" }}>{step.title}</div>
                <div style={{ fontSize: "12px", color: "var(--text-gray)", marginTop: "2px" }}>
                  {step.desc}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Privacy notice card */}
        <div
          style={{
            backgroundColor: "rgba(249,115,22,0.1)",
            border: "1px solid rgba(249,115,22,0.3)",
            borderRadius: "12px",
            padding: "16px 20px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              marginBottom: "8px",
              fontWeight: "600",
            }}
          >
            🔒 How your messages are protected
          </div>
          <p style={{ fontSize: "13px", color: "var(--text-gray)", lineHeight: "1.6" }}>
            Everything between this app and the server is encrypted: messages you send with UCP (AES-256-GCM), sign-in and received messages with HTTPS.
          </p>
        </div>
      </div>
    </div>
  );
}

export default RegisterPage;
