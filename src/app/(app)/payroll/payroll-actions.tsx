"use client";

import { useState, type FormEvent } from "react";

export function CreateDraftForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const yearMonth = String(new FormData(e.currentTarget).get("yearMonth") || "");
    try {
      const res = await fetch("/api/payroll/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ yearMonth }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create draft");
      window.location.href = `/payroll/${data.run.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create draft");
      setBusy(false);
    }
  }

  const now = new Date();
  const defaultYm = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  return (
    <form className="form inline" onSubmit={onSubmit}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label>
        Month
        <input name="yearMonth" type="month" required defaultValue={defaultYm} />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Creating…" : "Create draft"}
      </button>
    </form>
  );
}

export type FfEmployeeOption = {
  id: string;
  label: string;
};

export function CreateFullAndFinalForm({
  employees,
  defaultEmployeeId,
  defaultYearMonth,
}: {
  employees: FfEmployeeOption[];
  defaultEmployeeId?: string;
  defaultYearMonth?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const fd = new FormData(e.currentTarget);
    const yearMonth = String(fd.get("yearMonth") || "");
    const employeeId = String(fd.get("employeeId") || "");
    const noticeRaw = String(fd.get("noticePay") || "").trim();
    const leaveRaw = String(fd.get("leaveEncashment") || "").trim();
    const body: Record<string, unknown> = { yearMonth, employeeId };
    if (noticeRaw !== "") body.noticePay = Number(noticeRaw);
    if (leaveRaw !== "") body.leaveEncashment = Number(leaveRaw);
    try {
      const res = await fetch("/api/payroll/runs/full-and-final", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create full & final draft");
      window.location.href = `/payroll/${data.run.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create full & final draft");
      setBusy(false);
    }
  }

  const now = new Date();
  const defaultYm =
    defaultYearMonth ??
    `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  if (employees.length === 0) {
    return <p className="muted">Add an employee before creating a full &amp; final run.</p>;
  }

  return (
    <form className="form stack" onSubmit={onSubmit}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label>
        Month
        <input name="yearMonth" type="month" required defaultValue={defaultYm} />
      </label>
      <label>
        Employee
        <select name="employeeId" required defaultValue={defaultEmployeeId ?? employees[0]?.id}>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Notice pay (₹)
        <input name="noticePay" type="number" min={0} step="0.01" placeholder="optional" />
      </label>
      <label>
        Leave encashment (₹)
        <input name="leaveEncashment" type="number" min={0} step="0.01" placeholder="optional" />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Creating…" : "Create full & final"}
      </button>
    </form>
  );
}

export function MarkRulesVerifiedButton() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onClick() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/payroll/rules/verify", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not mark verified");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark verified");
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
      <button type="button" onClick={onClick} disabled={busy}>
        {busy ? "Saving…" : "Mark rules CA-verified"}
      </button>
    </div>
  );
}

export function RunActions({
  runId,
  status,
  canLock,
  canFilings = false,
}: {
  runId: string;
  status: "draft" | "locked";
  canLock: boolean;
  /** Owner/HR: re-run exporters if post-lock export failed. */
  canFilings?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function post(path: string, label: string, body?: unknown) {
    setError(null);
    setBusy(label);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: body !== undefined ? { "content-type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `Could not ${label}`);
      if (data.run?.id && data.run.id !== runId) {
        window.location.href = `/payroll/${data.run.id}`;
        return;
      }
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not ${label}`);
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {status === "draft" && (
        <>
          <button type="button" disabled={!!busy} onClick={() => post(`/api/payroll/runs/${runId}/calculate`, "calculate")}>
            {busy === "calculate" ? "Calculating…" : "Calculate"}
          </button>
          {canLock && (
            <button type="button" disabled={!!busy} onClick={() => post(`/api/payroll/runs/${runId}/lock`, "lock")}>
              {busy === "lock" ? "Locking…" : "Lock run"}
            </button>
          )}
        </>
      )}
      {status === "locked" && (
        <>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => post(`/api/payroll/runs/${runId}/adjustment`, "adjustment")}
          >
            {busy === "adjustment" ? "Creating…" : "Create adjustment"}
          </button>
          {canFilings && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => post(`/api/payroll/runs/${runId}/exports`, "regenerate exports", { notify: false })}
            >
              {busy === "regenerate exports" ? "Regenerating…" : "Regenerate exports"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
