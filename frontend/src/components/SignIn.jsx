import React, { useState } from "react";
import { Leaf, ArrowRight } from "lucide-react";
import { post } from "../shared.jsx";

export default function SignIn({ onLogin }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const credentials = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await post("/login", credentials);
      onLogin();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="sign-in">
      <form onSubmit={submit}>
        <div className="brand"><Leaf size={28} /><strong>田水智联</strong><span>FieldWater IoT</span></div>
        <h1>登录监测平台</h1>
        <label>账号<input name="username" required autoComplete="username" /></label>
        <label>密码<input name="password" type="password" required autoComplete="current-password" /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "登录中…" : "登录"} <ArrowRight size={17} /></button>
      </form>
    </main>
  );
}
