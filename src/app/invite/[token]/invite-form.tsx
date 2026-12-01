"use client";

import { useState, type FormEvent } from "react";

export function InviteAcceptForm({
  token,
  email,
  name,
  role,
}: {
  token: string;
  email: string;
  name: string;
  role: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    if (password !== confirm) {
      setError("Passwords do not match");
      setBusy(false);
      return;
    }
    const res = await fetch(`/api/invite/${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      window.location.href = "/";
      return;
    }
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    setError(body?.error ?? "Could not accept invite");
    setBusy(false);
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <p className="muted">
        Welcome, {name}. You&apos;re joining as <strong>{role}</strong> ({email}).
      </p>
      <label>
        Password (12+ characters)
        <input
          name="password"
          type="password"
          required
          minLength={12}
          autoComplete="new-password"
        />
      </label>
      <label>
        Confirm password
        <input
          name="confirm"
          type="password"
          required
          minLength={12}
          autoComplete="new-password"
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}>
        {busy ? "Creating account…" : "Set password and sign in"}
      </button>
    </form>
  );
}
