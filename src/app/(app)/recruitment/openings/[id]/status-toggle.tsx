"use client";

import { useState } from "react";

export function StatusToggle({ id, status }: { id: string; status: "open" | "closed" }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = status === "open" ? "closed" : "open";

  async function toggle() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/openings/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not update opening");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update opening");
      setBusy(false);
    }
  }

  return (
    <div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" onClick={toggle} disabled={busy}>
        {busy ? "Saving…" : next === "closed" ? "Close opening" : "Reopen opening"}
      </button>
    </div>
  );
}
