# Adapting Hrify

How to brand an install, change settings and statutory rules, invite users, and find domain code. One company per install — there is no multi-tenant theme store.

Statutory lock behavior, vault, and engine math remain as in the [v1 design](superpowers/specs/2026-11-30-india-hr-system-design.md). This guide is the adaptability surface for contributors and adopters.

## Branding and company settings

Owner (and HR where RBAC allows) use **Settings** (`/settings`):

| Field | Effect |
|---|---|
| Legal name | Company of record (setup + filings context) |
| Display name | Optional short name in shell / login when set |
| Logo | Upload; shown in shell, login, and careers |
| Accent color | Optional `#RRGGBB`; overrides the default Hrify accent token |
| FY / leave year start months | Payroll FY and leave year boundaries |
| PAN / TAN / PF / ESI / PT / GSTIN / address | Registrations shown in settings and used where exports need them |
| SMTP | Still env-based (`SMTP_*` in `.env`); settings UI reports whether SMTP is configured |

Company accent is applied as a CSS custom property when valid; invalid values are ignored.

## Rules YAML

Versioned statutory rules live under `rules/`:

```
rules/
  pf/    esi/    pt/    lwf/    tds/
```

Files are dated YAML (e.g. `in-national.2024-04-01.yaml`). The pure engine in `packages/payroll-engine` loads them; the app orchestrates runs and snapshots.

**To add or override a rule:**

1. Add a new versioned YAML under the right folder (prefer a new effective date over editing a locked-era file in place).
2. Extend or update golden fixtures so `npm test` covers the change.
3. Have a CA review rates/slabs for every work state in use.
4. Owner marks rules verified in the UI (sets `companies.rulesVerifiedAt`). **Lock remains blocked until this is set.**

Law changes ship as new files; locked runs keep the rule snapshot they used. Re-verify after YAML updates or when employees appear in a new state.

## Module map

Domain code converges on these folders (thin re-exports may remain at older paths such as `employees` / `recruitment` / `payroll`):

| Module | Path | Responsibility |
|---|---|---|
| Auth / company | `src/lib/auth`, `src/lib/company` | Sessions, RBAC, setup, settings, invites |
| People | `src/lib/people` | Employees, vault, documents, salary structures |
| Hire | `src/lib/hire` | Openings, careers apply, pipeline, offers, hire→employee |
| Time | `src/lib/time` | Leave (`time/leave`), attendance (`time/attendance`), freeze / payable days |
| Pay | `src/lib/pay` | Run orchestration, YTD TDS, F&F, lock/CA gate, exports, filings |
| ESS | `src/lib/ess` | `/me` APIs — payslips, tax declaration, own employee |
| Engine | `packages/payroll-engine` | Pure statutory math + rule loader |
| Shared | `src/lib/db`, `audit`, `uploads`, `email` | Infra used across modules |

UI routes roughly match: People `/employees`, Hire `/recruitment` + public `/careers`, Time `/leave` `/attendance`, Pay `/payroll` `/filings`, Me `/me/*`, Settings `/settings`.

Prefer importing from `@/lib/people`, `@/lib/hire`, `@/lib/time`, `@/lib/pay`, `@/lib/ess` (and deep paths under `time/` when needed).

## User invites

Owner/HR invite users from **Settings** (not the owner role — that is bootstrap-only via `/setup`).

1. Create invite: email + name + role (`hr` | `manager` | `employee`).
2. App stores only a hash of the token; email (if SMTP is configured) includes an accept link `/invite/<token>`.
3. Invitee sets a password (≥12 characters); invite is one-time and expires (7 days).
4. Roles are enforced by existing RBAC (`can()`); nav is role-filtered.

Without SMTP, use the accept path returned when the invite is created (or from the create response / audit trail in ops).

## `ENCRYPTION_KEY`

**Losing `ENCRYPTION_KEY` is unrecoverable for vault ciphertext.**

- Set once in `.env` (32 bytes, hex or base64 — see `.env.example`).
- Back it up offline with the same care as database backups.
- Rotating without a re-encrypt migration leaves Aadhaar/PAN/bank fields unreadible.
- Also keep `SESSION_SECRET` (≥32 chars), database credentials, and optionally `COOKIE_SECURE` / `UPLOADS_DIR` stable for the install.

Do not commit `.env`. Compose reads secrets from the env file at start.

## Sample production path

For a first live lock (rules CA review → dry-run → lock), follow the [sample adopter checklist](acmy-rollout.md).
