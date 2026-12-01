"use client";

import { useState, type FormEvent } from "react";

const INVITABLE_ROLES = ["hr", "manager", "employee"] as const;

export type LinkableEmployeeOption = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
};

export function InviteUserForm({
  linkableEmployees,
}: {
  linkableEmployees: LinkableEmployeeOption[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [acceptPath, setAcceptPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    setAcceptPath(null);
    setBusy(true);
    const form = e.currentTarget;
    const f = new FormData(form);
    const employeeRaw = String(f.get("employeeId") ?? "").trim();
    const body = {
      email: String(f.get("email") ?? "").trim(),
      name: String(f.get("name") ?? "").trim(),
      role: String(f.get("role") ?? ""),
      employeeId: employeeRaw || null,
    };
    try {
      const res = await fetch("/api/settings/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        acceptPath?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Could not send invite");
      setSaved(`Invite sent to ${body.email}.`);
      setAcceptPath(data.acceptPath ?? null);
      form.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send invite");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <h2>Invite user</h2>
      <p className="muted">
        Email a one-time link so they can set a password. Links expire in 7 days and cannot
        invite an owner. Optionally link an active employee so ESS resolves after accept.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saved && !error && (
        <p className="muted" role="status">
          {saved}
          {acceptPath ? (
            <>
              {" "}
              Share link if email is not configured: <code>{acceptPath}</code>
            </>
          ) : null}
        </p>
      )}
      <label>
        Name
        <input name="name" required maxLength={200} autoComplete="name" />
      </label>
      <label>
        Email
        <input name="email" type="email" required maxLength={320} autoComplete="email" />
      </label>
      <label>
        Role
        <select name="role" required defaultValue="hr">
          {INVITABLE_ROLES.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
      </label>
      <label>
        Link employee (optional)
        <select name="employeeId" defaultValue="">
          <option value="">None</option>
          {linkableEmployees.map((emp) => (
            <option key={emp.id} value={emp.id}>
              {emp.employeeCode} — {emp.firstName} {emp.lastName}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Sending…" : "Send invite"}
      </button>
    </form>
  );
}
