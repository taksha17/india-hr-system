"use client";

import { useState, type FormEvent } from "react";
import { IN_STATE_CODES } from "@/lib/employees/states";

export function NewEmployeeForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = Object.fromEntries([...f.entries()].filter(([, v]) => v !== ""));
    try {
      const res = await fetch("/api/employees", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not create employee");
      window.location.href = `/employees/${data.employee.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create employee");
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      {error && <p className="error" role="alert">{error}</p>}
      <label>First name<input name="firstName" required maxLength={100} /></label>
      <label>Last name<input name="lastName" required maxLength={100} /></label>
      <label>Work email<input name="workEmail" type="email" /></label>
      <label>Designation<input name="designation" /></label>
      <label>Department<input name="department" /></label>
      <label>
        Employment type
        <select name="employmentType" defaultValue="full_time">
          <option value="full_time">Full time</option>
          <option value="part_time">Part time</option>
          <option value="contract">Contract</option>
          <option value="intern">Intern</option>
        </select>
      </label>
      <label>Join date<input name="joinDate" type="date" required /></label>
      <label>
        Work state
        <select name="workState" required defaultValue="">
          <option value="" disabled>Select state / UT</option>
          {IN_STATE_CODES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Create employee"}</button>
    </form>
  );
}
