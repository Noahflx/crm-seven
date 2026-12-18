"use client";
import { useState } from "react";

export default function Login() {
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).catch(() => null);
    if (r?.ok) { window.location.href = "/"; return; }
    const j = await r?.json().catch(() => null);
    setErr(j?.error || "Couldn't sign in.");
    setBusy(false);
  };

  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1><span className="brand__mark" aria-hidden><i /><i /><i /></span>Dialer</h1>
        <p>Enter the team password.</p>
        <input className="input" type="password" autoFocus autoComplete="current-password" placeholder="Password"
          value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" />
        <button className="btn btn--primary" disabled={busy || !password}>{busy ? "Signing in…" : "Sign in"}</button>
        <div className="err" role="alert">{err}</div>
      </form>
    </main>
  );
}
