"use client";

import { useState, type FormEvent } from "react";
import type { CompanySettingsDto } from "@/lib/company/settings";

export function CompanySettingsForm({ initial }: { initial: CompanySettingsDto }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [hasLogo, setHasLogo] = useState(!!initial.logoPath);
  const [logoKey, setLogoKey] = useState(0);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);

    const emptyToNull = (v: FormDataEntryValue | null) => {
      if (typeof v !== "string") return null;
      const t = v.trim();
      return t === "" ? null : t;
    };

    const fyRaw = f.get("financialYearStartMonth");
    const leaveRaw = f.get("leaveYearStartMonth");
    const accentRaw = emptyToNull(f.get("accentColor"));

    const body = {
      legalName: String(f.get("legalName") ?? "").trim(),
      displayName: emptyToNull(f.get("displayName")),
      accentColor: accentRaw,
      pan: emptyToNull(f.get("pan")),
      tan: emptyToNull(f.get("tan")),
      pfRegistration: emptyToNull(f.get("pfRegistration")),
      esiRegistration: emptyToNull(f.get("esiRegistration")),
      ptRegistration: emptyToNull(f.get("ptRegistration")),
      gstin: emptyToNull(f.get("gstin")),
      registeredAddress: emptyToNull(f.get("registeredAddress")),
      financialYearStartMonth: Number(fyRaw),
      leaveYearStartMonth: Number(leaveRaw),
    };

    try {
      const res = await fetch("/api/settings/company", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not save settings");
      setSaved("Settings saved.");
      // Reload so shell/login accent + display name pick up server-rendered values.
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings");
      setBusy(false);
    }
  }

  async function onLogoChange(file: File | null) {
    if (!file) return;
    setError(null);
    setSaved(null);
    setLogoBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/settings/company/logo", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not upload logo");
      setHasLogo(true);
      setLogoKey((k) => k + 1);
      setSaved("Logo updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload logo");
    } finally {
      setLogoBusy(false);
    }
  }

  return (
    <div className="stack">
      <form className="form" onSubmit={onSubmit}>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {saved && !error && (
          <p className="muted" role="status">
            {saved}
          </p>
        )}

        <h2>Branding</h2>
        <label>
          Legal name
          <input name="legalName" required maxLength={200} defaultValue={initial.legalName} />
        </label>
        <label>
          Display name
          <input
            name="displayName"
            maxLength={200}
            defaultValue={initial.displayName ?? ""}
            placeholder={initial.legalName}
          />
        </label>
        <label>
          Accent color
          <input
            name="accentColor"
            type="text"
            pattern="#[0-9A-Fa-f]{6}"
            title="#RRGGBB"
            placeholder="#0A5C4F"
            defaultValue={initial.accentColor ?? ""}
          />
        </label>
        <p className="muted">Use #RRGGBB (for example #0A5C4F). Leave blank to clear and use the default Hrify accent.</p>

        <h2>Registrations</h2>
        <label>
          PAN
          <input name="pan" maxLength={20} defaultValue={initial.pan ?? ""} />
        </label>
        <label>
          TAN
          <input name="tan" maxLength={20} defaultValue={initial.tan ?? ""} />
        </label>
        <label>
          PF registration
          <input name="pfRegistration" maxLength={40} defaultValue={initial.pfRegistration ?? ""} />
        </label>
        <label>
          ESI registration
          <input name="esiRegistration" maxLength={40} defaultValue={initial.esiRegistration ?? ""} />
        </label>
        <label>
          PT registration
          <input name="ptRegistration" maxLength={40} defaultValue={initial.ptRegistration ?? ""} />
        </label>
        <label>
          GSTIN
          <input name="gstin" maxLength={20} defaultValue={initial.gstin ?? ""} />
        </label>
        <label>
          Registered address
          <textarea name="registeredAddress" rows={3} maxLength={500} defaultValue={initial.registeredAddress ?? ""} />
        </label>
        <label>
          Financial year start month
          <input
            name="financialYearStartMonth"
            type="number"
            min={1}
            max={12}
            required
            defaultValue={initial.financialYearStartMonth}
          />
        </label>
        <label>
          Leave year start month
          <input
            name="leaveYearStartMonth"
            type="number"
            min={1}
            max={12}
            required
            defaultValue={initial.leaveYearStartMonth}
          />
        </label>

        <button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </form>

      <div className="stack">
        <h2>Logo</h2>
        <p className="muted">PNG or JPG, max 5 MB. Shown on shell, login, and careers.</p>
        {hasLogo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={logoKey}
            className="hrify-logo-preview"
            src={`/api/settings/company/logo?v=${logoKey}`}
            alt="Company logo"
            width={120}
            height={120}
          />
        ) : (
          <p className="muted">No logo uploaded yet.</p>
        )}
        <label>
          Upload logo
          <input
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            disabled={logoBusy}
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              void onLogoChange(file);
              e.target.value = "";
            }}
          />
        </label>
        {logoBusy ? <p className="muted">Uploading…</p> : null}
      </div>

      <div className="stack">
        <h2>Email (SMTP)</h2>
        <p className="muted">
          SMTP stays environment-only in this release ({initial.smtpConfigured ? "configured" : "not configured"}
          ). Set <code>SMTP_HOST</code> (and related vars) on the server.
        </p>
      </div>

      <div className="stack">
        <h2>Rules verification</h2>
        <p className="muted">
          {initial.rulesVerifiedAt
            ? `Rules verified ${initial.rulesVerifiedAt.slice(0, 10)}.`
            : "Statutory rules are not CA-verified yet."}{" "}
          Owners can mark rules verified from <a href="/payroll">Payroll</a>.
        </p>
      </div>
    </div>
  );
}
