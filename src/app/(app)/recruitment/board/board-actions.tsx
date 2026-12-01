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
  const [offerOpen, setOfferOpen] = useState(false);
  const [designation, setDesignation] = useState("");
  const [annualCtc, setAnnualCtc] = useState("");
  const [joinDate, setJoinDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [employmentType, setEmploymentType] = useState("full_time");

  async function run(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    const err = await fn();
    setBusy(false);
    if (err) setError(err);
    else {
      setOfferOpen(false);
      router.refresh();
    }
  }

  return (
    <div className="board-actions">
      {stage === "applied" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => post(`/api/applications/${applicationId}/stage`, { stage: "screening" }))}
        >
          Screening
        </button>
      )}
      {(stage === "applied" || stage === "screening") && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => post(`/api/applications/${applicationId}/stage`, { stage: "interview" }))}
        >
          Interview
        </button>
      )}
      {(stage === "screening" || stage === "interview") && !offerOpen && (
        <button type="button" disabled={busy} onClick={() => setOfferOpen(true)}>
          Send offer…
        </button>
      )}
      {offerOpen && (
        <form
          className="offer-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              post(`/api/applications/${applicationId}/offer`, {
                designation: designation.trim(),
                annualCtc: annualCtc.trim(),
                joinDate,
                employmentType,
              }),
            );
          }}
        >
          <label>
            Designation
            <input required value={designation} onChange={(e) => setDesignation(e.target.value)} maxLength={200} />
          </label>
          <label>
            Annual CTC (INR)
            <input required value={annualCtc} onChange={(e) => setAnnualCtc(e.target.value)} inputMode="decimal" />
          </label>
          <label>
            Join date
            <input required type="date" value={joinDate} onChange={(e) => setJoinDate(e.target.value)} />
          </label>
          <label>
            Employment type
            <select value={employmentType} onChange={(e) => setEmploymentType(e.target.value)}>
              <option value="full_time">Full time</option>
              <option value="part_time">Part time</option>
              <option value="contract">Contract</option>
              <option value="intern">Intern</option>
            </select>
          </label>
          <div className="board-actions">
            <button type="submit" disabled={busy || !designation.trim() || !annualCtc.trim()}>
              Confirm offer
            </button>
            <button type="button" disabled={busy} onClick={() => setOfferOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {stage === "offer" && (
        <button type="button" disabled={busy} onClick={() => run(() => post(`/api/applications/${applicationId}/hire`, {}))}>
          Hire
        </button>
      )}
      {stage !== "hired" && stage !== "rejected" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => post(`/api/applications/${applicationId}/stage`, { stage: "rejected" }))}
        >
          Reject
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
