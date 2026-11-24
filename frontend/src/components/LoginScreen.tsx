import { useState, type FormEvent } from "react";
import { signIn, signUp } from "../services/auth";

export interface LoginScreenProps {
  onSignedIn: () => void;
}

export function LoginScreen({ onSignedIn }: LoginScreenProps) {
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "sign-in") await signIn(email.trim(), password);
      else await signUp(email.trim(), password, accessCode);
      onSignedIn();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-stage">
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand">
          <span className="vocus-logo" aria-label="vocus studios"><b>vocus</b><i /><em>studios</em></span>
        </div>
        <h1 id="login-title">Mark</h1>
        <p className="login-sub">Talk, and watch your workflow draw itself.</p>

        <div className="login-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "sign-in"} className={mode === "sign-in" ? "active" : ""} onClick={() => { setMode("sign-in"); setError(null); }}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === "sign-up"} className={mode === "sign-up" ? "active" : ""} onClick={() => { setMode("sign-up"); setError(null); }}>Create account</button>
        </div>

        <form onSubmit={(event) => void submit(event)} className="login-form">
          <label>
            <span>Email</span>
            <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
          </label>
          <label>
            <span>Password</span>
            <input type="password" autoComplete={mode === "sign-in" ? "current-password" : "new-password"} required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "sign-in" ? "Your password" : "At least 8 characters"} />
          </label>
          {mode === "sign-up" && (
            <label>
              <span>Access code <small>(from the Vocus team)</small></span>
              <input type="text" autoComplete="off" value={accessCode} onChange={(event) => setAccessCode(event.target.value)} placeholder="Leave empty if you weren't given one" />
            </label>
          )}
          {error && <p className="login-error" role="alert">{error}</p>}
          <button type="submit" className="login-submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}
          </button>
        </form>
        <p className="login-foot">Each account gets its own private, isolated workspace.</p>
      </section>
    </main>
  );
}
