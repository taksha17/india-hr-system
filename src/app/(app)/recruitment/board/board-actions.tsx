"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Props = { applicationId: string; stage: string };

async function post(path: string, body?: unknown): Promise<string | null> {
  const res = await fetch(path, {
    method: "POST",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return null;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  return data?.error || `Request failed (${res.status})`;
}

export function BoardActions({ applicationId, stage }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    const err = await fn();
    setBusy(false);
    if (err) setError(err);
    else router.refresh();
  }

  return (
    <div className="board-actions">
      {stage === "applied" && (
        <button type="button" disabled={busy} onClick={() => run(() => post(`/api/applications/${applicationId}/stage`, { stage: "screening" }))}>
          Screening
        </button>
      )}
      {(stage === "applied" || stage === "screening") && (
        <button type="button" disabled={busy} onClick={() => run(() => post(`/api/applications/${applicationId}/stage`, { stage: "interview" }))}>
          Interview
        </button>
      )}
      {(stage === "screening" || stage === "interview") && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(() =>
              post(`/api/applications/${applicationId}/offer`, {
                designation: "Role",
                annualCtc: "600000",
                joinDate: new Date().toISOString().slice(0, 10),
                employmentType: "full_time",
              }),
            )
          }
        >
          Send offer
        </button>
      )}
      {stage === "offer" && (
        <button type="button" disabled={busy} onClick={() => run(() => post(`/api/applications/${applicationId}/hire`, {}))}>
          Hire
        </button>
      )}
      {stage !== "hired" && stage !== "rejected" && (
        <button type="button" disabled={busy} onClick={() => run(() => post(`/api/applications/${applicationId}/stage`, { stage: "rejected" }))}>
          Reject
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
