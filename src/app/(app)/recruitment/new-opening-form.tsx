"use client";

import { useState, type FormEvent } from "react";

export function NewOpeningForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const body = Object.fromEntries([...new FormData(e.currentTarget).entries()].filter(([, v]) => v !== ""));
    try {
      const res = await fetch("/api/openings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create opening");
      window.location.href = `/recruitment/openings/${data.opening.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create opening");
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      {error && <p className="error" role="alert">{error}</p>}
      <label>Title<input name="title" required maxLength={200} /></label>
      <label>Location<input name="location" required maxLength={200} /></label>
      <label>Salary range<input name="salaryRange" maxLength={100} placeholder="e.g. ₹12–18 LPA" /></label>
      <label>
        Description
        <textarea name="description" required rows={6} maxLength={20000} />
      </label>
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Create opening"}</button>
    </form>
  );
}
