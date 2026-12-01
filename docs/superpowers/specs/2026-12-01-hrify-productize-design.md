# Hrify — Productize Design Spec

**Date:** 2026-12-01  
**Status:** Draft for review  
**License:** AGPL-3.0  
**Repo:** `india-hr-system` (git remote / folder name may stay; product name in UI and docs is **Hrify**)  
**Parent:** Builds on `docs/superpowers/specs/2026-11-30-india-hr-system-design.md` (v1 functional spine). This spec does not reopen statutory scope or tenancy.

## 1. Intent

Turn the working India HR + statutory payroll spine into an **open-source product** that strangers can self-host, trust in a demo, and adapt — without becoming a Workday/Paycom clone or a multi-tenant SaaS.

**Success looks like:**

- A new adopter can clone, `docker compose up`, complete setup, and run a credible hire → attendance → draft → CA verify → lock → filings path with a UI that feels intentional.
- Contributors can find domain code by module name, change branding/settings/rules without spelunking, and extend one area without breaking others.
- Acmy (or any similar SME) remains a valid first production adopter via the existing rollout checklist pattern.

**Non-goals:**

- Multi-company / multi-tenant cloud
- Plugin marketplace or white-label theme store
- Guaranteed portal-ready statutory filing without CA verification
- Cloning enterprise HCM breadth (performance, benefits marketplaces, global payroll, etc.)

## 2. Decisions (locked)

| Topic | Choice |
|---|---|
| Product name | **Hrify** (UI, README hero, package display); repo path may remain `india-hr-system` until a deliberate rename |
| Approach | Productize (UI + IA + module layout + adaptability surfaces + buyer-critical gaps) — not polish-only, not platform rewrite |
| Tenancy | Unchanged: one company per install |
| License | AGPL-3.0-only |
| Engine boundary | Keep `packages/payroll-engine` pure (no DB/network); app orchestrates |
| Primary buyers | India SME owner/HR; CA verifies rules before lock |
| Visual bar | Marketable professional product UI; not internal admin chrome |

## 3. Positioning

**One-liner:** Self-hosted HR + India statutory payroll for SMEs — AGPL, one company per install, rules you can verify and adapt.

**Audience:**

- Operators: HR/owner at ~5–50 employees
- Validators: CA/accountant (rules verification gate)
- Contributors: engineers adapting YAML rules, branding, or a domain module

**Adaptability (v1.1 meaning):**

- Company branding and settings
- Versioned statutory YAML + CA gate
- Clear domain modules for extension
- Not: plugins, multi-tenant themes, or per-customer forks required for basic setup

## 4. Information architecture & UI

### 4.1 Shell

- **Desktop:** left sidebar + top bar  
- **Mobile:** drawer nav + compact top bar  
- **Top bar:** company mark + **Hrify** wordmark, current user menu (name, role, logout)  
- **Home (`/`):** role dashboard — not a raw link dump  
  - Owner/HR: current payroll month status, open blockers (unverified rules, unfrozen attendance, draft exceptions), shortcuts to Pay / Time / People  
  - Manager: team leave pending + attendance glance  
  - Employee: ESS shortcuts (leave, payslips, tax, attendance)

Nav is **role-filtered** (RBAC already exists; shell must honor `can()` so non-HR never see Pay/Filings/Settings as primary destinations).

### 4.2 Nav groups

| Group | Routes (illustrative) | Who |
|---|---|---|
| People | `/employees` | owner, hr, manager (scoped) |
| Hire | `/recruitment`, board, openings | owner, hr |
| Time | `/leave`, `/attendance` | owner, hr, manager (scoped) |
| Pay | `/payroll`, `/filings` | owner, hr |
| Me | `/me/*` | any user linked to an employee (incl. managers) |
| Settings | `/settings` (company, users/invites, rules verification, email) | owner; hr where appropriate |

Careers remain public: `/careers`, `/careers/[slug]`.

### 4.3 Visual system

- CSS variables under a Hrify prefix (e.g. `--hrify-fg`, `--hrify-accent`, …) plus company accent override from settings when set  
- Purposeful typography (not bare `system-ui` as the only voice)  
- Calm professional palette; avoid generic AI looks (purple gradients, cream+terracotta serif defaults, glow pills)  
- Shared UI primitives: page header (title + one primary action), status chips, empty states with a single next step, tables for dense HR data, confirm patterns for lock/freeze/delete-draft  
- Login, setup, and authenticated shell share the same brand signal (Hrify + company name)

### 4.4 Seamless operator flows

Same chrome and explicit next steps for:

1. **Hire → employee → invite login**  
2. **Attendance freeze → payroll draft → calculate → CA verify → lock → filings download**  
3. **ESS payslip** available after lock without HR email dependency (email remains a nicety)

## 5. Adaptability surfaces

| Surface | Behavior |
|---|---|
| Branding | Legal name, optional display name, logo upload, optional accent color → shell, login, careers |
| Company | FY start month, PAN/TAN/PF/ESI/PT registrations, SMTP |
| Users | Invite by email + role (token link); owner bootstrap via setup unchanged |
| Rules | Existing `rules/{pf,esi,pt,lwf,tds}` YAML; document add/override; lock still requires `rulesVerifiedAt` |
| Env | `ENCRYPTION_KEY`, `SESSION_SECRET`, DB, `UPLOADS_DIR`, `COOKIE_SECURE` — stable contracts |

Losing `ENCRYPTION_KEY` remains unrecoverable for vault ciphertext (documented loudly).

## 6. Backend module layout

Refactor **toward** these folders (incremental moves + re-exports OK; no flag-day rewrite):

| Module | Responsibility |
|---|---|
| `auth` / `company` | sessions, RBAC, setup, settings APIs |
| `people` | employees, vault, documents, salary structures |
| `hire` | openings, careers apply, pipeline, offers, hire→employee |
| `time` | leave policies/requests, attendance, freeze, payable days |
| `pay` | run orchestration, lock/CA gate, exports, filings |
| `ess` | `/me` APIs and pages only |
| `packages/payroll-engine` | pure statutory math + rule loader |
| Shared | `db`, `audit`, `uploads`, `email`, UI kit |

Route groups and `src/lib/*` should converge on the same names so OSS contributors navigate by domain.

## 7. Feature gaps in this wave

Must land with productize (buyer-critical / already parked as hard gates):

| Gap | Requirement |
|---|---|
| YTD TDS | `runService.calculate` aggregates TDS from earlier locked runs in the FY (or equivalent) into engine `ytdTds` — not hardcoded `0` |
| F&F path | Exit settlement as a first-class run type (or exit-month branch) calling `computeFullAndFinal` with notice/leave/gratuity inputs; UI entry from employee exit |
| User invites | Owner/HR creates invite; email link sets password; roles respected |

Already addressed in final-review fix wave (retain): engine finite-number rule loading, export generate/download audit, CI `typecheck`.

Still ops gates (docs, not blockers for OSS productize merge): Acmy-style dry-run before first live lock; CA verification for states in use.

## 8. Documentation (OSS)

| Doc | Purpose |
|---|---|
| `README.md` | Hrify product page: what it is, screenshots later, Compose quickstart, license |
| `docs/adapting.md` | Branding, settings, rules YAML, module map for contributors |
| `docs/acmy-rollout.md` | Keep as sample adopter checklist (rename to “sample rollout” in README link text if helpful) |
| Existing design/plan | v1 statutory spine remains authoritative for payroll behavior |

## 9. Delivery shape (for the later implementation plan)

Suggested plan stages (detail left to `writing-plans`):

1. Brand + design tokens + shell/nav/dashboard (Hrify chrome)  
2. Settings (company + branding + SMTP)  
3. Module folder convergence (move/alias without behavior change)  
4. User invites  
5. YTD TDS + F&F run path  
6. OSS docs (`adapting.md`, README rewrite) + smoke against Compose  

Testing: extend Vitest for invites, YTD, F&F orchestration; keep engine goldens; typecheck in CI; manual UI pass on role dashboards and the three seamless flows.

## 10. Out of scope for this spec

- Renaming the git repository or npm package name (optional follow-up)  
- Full Compose browser E2E automation  
- Perfect EPFO/ESIC/IT portal file acceptance  
- Manager nav polish beyond RBAC filtering  
- Holiday calendar-by-state automation  

## 11. Relationship to v1 spec

Statutory engine behavior, lock immutability, vault/audit, single-company install, and careers security rules from `2026-11-30-india-hr-system-design.md` **stand** unless this document explicitly supersedes them (UI shell, branding, invites, YTD/F&F wiring, module layout, product naming).
