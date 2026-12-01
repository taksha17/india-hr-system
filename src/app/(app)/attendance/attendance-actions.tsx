"use client";

import { useState, type FormEvent } from "react";
import { ATTENDANCE_STATUSES } from "@/lib/attendance/csv";

export function SetDayForm({
  employees,
  frozen,
}: {
  employees: { id: string; label: string }[];
  frozen: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/attendance", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          employeeId: String(f.get("employeeId") || ""),
          date: String(f.get("date") || ""),
          status: String(f.get("status") || ""),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not save day");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save day");
      setBusy(false);
    }
  }

  if (frozen) {
    return <p className="muted">Month is frozen — unfreeze to edit days.</p>;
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
            Select employee
          </option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Date
        <input name="date" type="date" required />
      </label>
      <label>
        Status
        <select name="status" required defaultValue="present">
          {ATTENDANCE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={busy || employees.length === 0}>
        {busy ? "Saving…" : "Save day"}
      </button>
    </form>
  );
}

export function ImportCsvForm({ frozen }: { frozen: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ upserted: number; errors: { line: number; message: string }[] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/attendance/import", { method: "POST", body: f });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not import CSV");
      setResult({ upserted: data.upserted ?? 0, errors: data.errors ?? [] });
      setBusy(false);
      if ((data.errors ?? []).length === 0) window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import CSV");
      setBusy(false);
    }
  }

  if (frozen) {
    return <p className="muted">Month is frozen — unfreeze before importing.</p>;
  }

  return (
    <form className="form" onSubmit={onSubmit} encType="multipart/form-data">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <p className="muted" role="status">
          Upserted {result.upserted} row{result.upserted === 1 ? "" : "s"}
          {result.errors.length > 0 ? `; ${result.errors.length} error(s)` : ""}.
        </p>
      )}
      {result && result.errors.length > 0 && (
        <ul className="list">
          {result.errors.slice(0, 20).map((err) => (
            <li key={`${err.line}-${err.message}`}>
              Line {err.line}: {err.message}
            </li>
          ))}
        </ul>
      )}
      <label>
        CSV file
        <input name="file" type="file" accept=".csv,text/csv" required />
      </label>
      <p className="muted">Columns: employee_code, date, status</p>
      <button type="submit" disabled={busy}>
        {busy ? "Importing…" : "Import CSV"}
      </button>
    </form>
  );
}

export function FreezeControls({ yearMonth, frozen }: { yearMonth: string; frozen: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/freeze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ yearMonth, frozen: !frozen }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not update freeze");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update freeze");
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p>
        Status:{" "}
        <strong>{frozen ? "Frozen" : "Open"}</strong>
        {frozen ? " — edits and CSV import blocked until unfrozen." : ""}
      </p>
      <button type="button" onClick={toggle} disabled={busy}>
        {busy ? "Working…" : frozen ? "Unfreeze month" : "Freeze month"}
      </button>
    </div>
  );
}

export function MonthPicker({
  yearMonth,
  employeeId,
}: {
  yearMonth: string;
  employeeId?: string;
}) {
  return (
    <form className="form" method="get">
      <label>
        Month
        <input name="yearMonth" type="month" defaultValue={yearMonth} required />
      </label>
      {employeeId ? <input type="hidden" name="employeeId" value={employeeId} /> : null}
      <button type="submit">Go</button>
    </form>
  );
}

/** HR focus control: navigates with employeeId (+ yearMonth) so payable days is reachable. */
export function EmployeeFocusPicker({
  yearMonth,
  employeeId,
  employees,
}: {
  yearMonth: string;
  employeeId?: string;
  employees: { id: string; label: string }[];
}) {
  return (
    <form className="form" method="get">
      <input type="hidden" name="yearMonth" value={yearMonth} />
      <label>
        Focus employee
        <select name="employeeId" defaultValue={employeeId ?? ""}>
          <option value="">All employees (month overview)</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit">Show</button>
    </form>
  );
}
