"use client";

import { useState, type FormEvent } from "react";

export function RequestLeaveForm({
  policies,
  employeeId,
  canPickEmployee,
  employees,
}: {
  policies: { id: string; code: string; name: string }[];
  employeeId?: string;
  canPickEmployee?: boolean;
  employees?: { id: string; label: string }[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body: Record<string, string> = {
      policyId: String(f.get("policyId") || ""),
      from: String(f.get("from") || ""),
      to: String(f.get("to") || ""),
      reason: String(f.get("reason") || ""),
    };
    const emp = String(f.get("employeeId") || employeeId || "");
    if (emp) body.employeeId = emp;
    try {
      const res = await fetch("/api/leave/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not request leave");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not request leave");
      setBusy(false);
    }
  }

  if (policies.length === 0) {
    return <p className="muted">No active leave policies yet. HR must create one first.</p>;
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {canPickEmployee && employees && employees.length > 0 && (
        <label>
          Employee
          <select name="employeeId" required defaultValue="">
            <option value="" disabled>
              Select employee
            </option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Policy
        <select name="policyId" required defaultValue="">
          <option value="" disabled>
            Select policy
          </option>
          {policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        From
        <input name="from" type="date" required />
      </label>
      <label>
        To
        <input name="to" type="date" required />
      </label>
      <label>
        Reason
        <textarea name="reason" required maxLength={2000} rows={3} />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Submitting…" : "Request leave"}
      </button>
    </form>
  );
}

export function PolicyForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = {
      code: String(f.get("code") || ""),
      name: String(f.get("name") || ""),
      daysPerYear: String(f.get("daysPerYear") || ""),
    };
    try {
      const res = await fetch("/api/leave/policies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create policy");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create policy");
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
      <label>
        Code
        <input name="code" required maxLength={20} placeholder="CL" />
      </label>
      <label>
        Name
        <input name="name" required maxLength={100} placeholder="Casual Leave" />
      </label>
      <label>
        Days per year
        <input name="daysPerYear" type="number" min={0} step={0.5} required defaultValue={12} />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Add policy"}
      </button>
    </form>
  );
}

export function GrantBalanceForm({
  policies,
  employees,
}: {
  policies: { id: string; code: string; name: string }[];
  employees: { id: string; label: string }[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const year = new Date().getFullYear();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = {
      employeeId: String(f.get("employeeId") || ""),
      policyId: String(f.get("policyId") || ""),
      leaveYear: Number(f.get("leaveYear")),
      daysRemaining: String(f.get("daysRemaining") || ""),
    };
    try {
      const res = await fetch("/api/leave/policies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not grant balance");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grant balance");
      setBusy(false);
    }
  }

  if (policies.length === 0 || employees.length === 0) {
    return <p className="muted">Add a policy and at least one employee before granting balances.</p>;
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label>
        Employee
        <select name="employeeId" required defaultValue="">
          <option value="" disabled>
            Select
          </option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Policy
        <select name="policyId" required defaultValue="">
          <option value="" disabled>
            Select
          </option>
          {policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Leave year
        <input name="leaveYear" type="number" required defaultValue={year} min={2000} max={2100} />
      </label>
      <label>
        Days remaining
        <input name="daysRemaining" type="number" min={0} step={0.5} required />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Grant balance"}
      </button>
    </form>
  );
}

export function DecideButtons({ requestId }: { requestId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approved" | "rejected" | null>(null);

  async function decide(decision: "approved" | "rejected") {
    setError(null);
    setBusy(decision);
    try {
      const res = await fetch(`/api/leave/requests/${requestId}/decide`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not decide leave");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decide leave");
      setBusy(null);
    }
  }

  return (
    <div className="row">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="button" disabled={!!busy} onClick={() => decide("approved")}>
        {busy === "approved" ? "Approving…" : "Approve"}
      </button>
      <button type="button" className="secondary" disabled={!!busy} onClick={() => decide("rejected")}>
        {busy === "rejected" ? "Rejecting…" : "Reject"}
      </button>
    </div>
  );
}
