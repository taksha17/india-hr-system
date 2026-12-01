"use client";

import { useState, type FormEvent } from "react";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function SetupForm({ defaultCompanyName }: { defaultCompanyName: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const form = new FormData(e.currentTarget);
    const res = await fetch("/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyName: form.get("companyName"),
        ownerName: form.get("ownerName"),
        email: form.get("email"),
        password: form.get("password"),
        financialYearStartMonth: Number(form.get("financialYearStartMonth")),
      }),
    });
    if (res.ok) {
      window.location.href = "/";
      return;
    }
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    setError(body?.error ?? "Setup failed");
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit}>
      <label>
        Company legal name
        <input name="companyName" required defaultValue={defaultCompanyName} />
      </label>
      <label>
        Financial year starts in
        <select name="financialYearStartMonth" defaultValue="4">
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
      </label>
      <label>
        Owner name
        <input name="ownerName" required autoComplete="name" />
      </label>
      <label>
        Owner email
        <input name="email" type="email" required autoComplete="email" />
      </label>
      <label>
        Password (12+ characters)
        <input name="password" type="password" required minLength={12} autoComplete="new-password" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={busy}>
        Create company
      </button>
    </form>
  );
}
