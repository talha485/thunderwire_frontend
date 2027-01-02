import { useState } from "react";
import Logo from "../components/Logo";
import Button from "../components/Button";
import InputField from "../components/InputField";
import ErrorBanner from "../components/ErrorBanner";
import ServerAddress from "../components/ServerAddress";
import { forgotPassword, resetPassword } from "../api";

// ForgotPasswordPage - email -> 6-digit code -> new password
function ForgotPasswordPage({ navigate }) {
  const [step, setStep] = useState("email"); // email | code | done
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const run = async (action, next) => {
    if (loading) return; // Enter still works while the button is disabled
    setError("");
    setLoading(true);
    try {
      await action();
      setStep(next);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const sendCode = () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address");
    setCode("");
    run(() => forgotPassword(email.trim()), "code");
  };

  const savePassword = () => {
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code");
    if (password.length < 8) return setError("Password must be at least 8 characters");
    if (password !== confirmPassword) return setError("Passwords do not match");
    run(() => resetPassword(email.trim(), code.trim(), password), "done");
  };

  const onEnter = (action) => (e) => e.key === "Enter" && action();
  const texts = {
    email: ["Forgot your password?", "Enter the email of your account to get a code"],
    code: ["Enter the code", `If ${email.trim()} has an account, a 6-digit code was sent. It is valid for 10 minutes.`],
    done: ["Password changed", "You can sign in with your new password now"],
  };
  const [title, text] = texts[step];

  return (
    <div style={{ display: "flex", height: "100vh", alignItems: "center", justifyContent: "center", padding: "40px", backgroundColor: "var(--bg-main)" }}>
      <div style={{ width: "100%", maxWidth: "420px", display: "flex", flexDirection: "column", alignItems: "center", gap: "20px" }}>
        <Logo size="medium" showText={false} />
        <div style={{ textAlign: "center" }}>
          <h1 style={{ fontSize: "26px", fontWeight: "700", color: "var(--text-white)" }}>{title}</h1>
          <p style={{ fontSize: "14px", color: "var(--text-gray)", marginTop: "6px", overflowWrap: "anywhere" }}>{text}</p>
        </div>

        <ErrorBanner message={error} />

        {step === "email" && (
          <>
            <InputField label="EMAIL" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={onEnter(sendCode)} autoFocus />
            <Button variant="primary" fullWidth onClick={sendCode} disabled={loading}>
              {loading ? "Sending..." : "Send code"}
            </Button>
          </>
        )}

        {step === "code" && (
          <>
            <InputField label="CODE" placeholder="6 digits" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
            <InputField label="NEW PASSWORD" type="password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
            <InputField label="CONFIRM" type="password" placeholder="••••••••" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} onKeyDown={onEnter(savePassword)} />
            <Button variant="primary" fullWidth onClick={savePassword} disabled={loading}>
              {loading ? "Please wait..." : "Change password"}
            </Button>
            <button className="link-button" onClick={sendCode} disabled={loading}>Send a new code</button>
          </>
        )}

        {step !== "done" ? (
          <button className="link-button" onClick={() => navigate("login")}>Back to sign in</button>
        ) : (
          <Button variant="primary" fullWidth onClick={() => navigate("login")}>Sign in</Button>
        )}
        {step === "email" && <ServerAddress />}
      </div>
    </div>
  );
}

export default ForgotPasswordPage;
