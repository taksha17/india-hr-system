"use client";

import { useState, type FormEvent } from "react";

export function TaxDeclarationForm({
  financialYear,
  initialRegime,
  initialExemptions,
}: {
  financialYear: string;
  initialRegime: "old" | "new";
  initialExemptions: number;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const exemptionsRaw = String(f.get("exemptions") || "0");
    const exemptions = Number(exemptionsRaw);
    try {
      const res = await fetch("/api/me/tax", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          financialYear,
          regime: String(f.get("regime") || "new"),
          exemptions: Number.isFinite(exemptions) ? exemptions : 0,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not save tax declaration");
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save tax declaration");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saved && <p className="muted">Saved for FY {financialYear}.</p>}
      <label>
        Regime
        <select name="regime" defaultValue={initialRegime} required>
          <option value="new">New</option>
          <option value="old">Old</option>
        </select>
      </label>
      <label>
        Exemptions (₹)
        <input
          name="exemptions"
          type="number"
          min={0}
          step={1}
          defaultValue={initialExemptions}
          required
        />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save declaration"}
      </button>
    </form>
  );
}
