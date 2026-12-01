"use client";

import { useState, type FormEvent } from "react";

export function ApplyForm({ slug }: { slug: string }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/careers/${encodeURIComponent(slug)}/apply`, {
        method: "POST",
        body: new FormData(e.currentTarget),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not submit your application");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit your application");
    } finally {
      setBusy(false);
    }
  }

  if (done) return <p role="status">Thanks! Your application has been received.</p>;

  return (
    <form className="form" onSubmit={onSubmit}>
      {error && <p className="error" role="alert">{error}</p>}
      <label>Full name<input name="name" required maxLength={200} autoComplete="name" /></label>
      <label>Email<input name="email" type="email" required maxLength={320} autoComplete="email" /></label>
      <label>Phone<input name="phone" type="tel" maxLength={30} autoComplete="tel" /></label>
      <label>
        Resume (PDF, DOC or DOCX, max 5 MB)
        <input name="resume" type="file" required accept=".pdf,.doc,.docx" />
      </label>
      <button type="submit" disabled={busy}>{busy ? "Submitting…" : "Submit application"}</button>
    </form>
  );
}
