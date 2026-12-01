"use client";

import { useState } from "react";

export function RegenerateExportsButton({ runId }: { runId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onClick() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/payroll/runs/${runId}/exports`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notify: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not regenerate exports");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not regenerate exports");
      setBusy(false);
    }
  }

  return (
    <div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={onClick}>
        {busy ? "Regenerating…" : "Regenerate exports"}
      </button>
    </div>
  );
}

export function GenerateForm16Button({ fy }: { fy: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onClick() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/payroll/filings/form16", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fy }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not generate Form 16");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate Form 16");
      setBusy(false);
    }
  }

  return (
    <div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={onClick}>
        {busy ? "Generating…" : `Generate Form 16 for FY ${fy}`}
      </button>
    </div>
  );
}
