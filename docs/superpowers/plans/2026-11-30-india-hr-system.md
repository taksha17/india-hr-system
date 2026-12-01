# India HR System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a self-hosted AGPL India HR + statutory payroll app (Docker Compose) that can hire via careers, manage employees/leave/attendance, lock a monthly payroll run, and export payslips plus PF/ESI/PT/TDS artefacts.

**Architecture:** Next.js App Router monolith with an isolated `packages/payroll-engine` package (pure functions, no DB/network). Versioned YAML rule files under `rules/`. PostgreSQL via Drizzle. Single-company install; public surface limited to `/careers`.

**Tech Stack:** Next.js 15 (App Router) + TypeScript, PostgreSQL, Drizzle ORM, argon2, Vitest (engine + lib), Nodemailer, PDFKit, Docker Compose, AGPL-3.0.

**Spec:** `docs/superpowers/specs/2026-11-30-india-hr-system-design.md`

## Global Constraints

- License: AGPL-3.0 on every source distribution; include `LICENSE` and repo-root copyright notice
- Tenancy: exactly one company per install — no tenant_id columns
- Financial year default start: 1 April
- Roles: `owner` | `hr` | `manager` | `employee` (plus unauthenticated applicant on careers only)
- Managers must never receive salary, bank, Aadhaar, or PAN fields in any API response
- Vault fields encrypted at rest with `ENCRYPTION_KEY` from env; every vault read/write writes an audit event
- Payroll run statuses: `draft` | `locked`; locked runs are immutable; fixes use adjustment runs
- Until company `rulesVerifiedAt` is set, lock is blocked and UI shows unverified banner
- Careers uploads: PDF/DOC/DOCX only, max 5 MB, stored under non-executable `uploads/resumes/`
- v1 attendance sources: manual + CSV only (no biometric)
- No multi-company, no portal auto-filing, no WhatsApp/SMS in v1

## Review Focus

- Mid-month joiner with missing PAN → draft line shows blocker; lock excludes them with reason (Task 10)
- Manager GETs employee detail → 403 on vault/salary routes; response body has no CTC/bank/PAN/Aadhaar keys (Task 3)
- Second draft create for same calendar month → rejected; only one open draft per month (Task 10)
- Resume upload `.exe` renamed to `.pdf` → rejected by content-type + magic-byte check (Task 4)
- Lock attempted while any line uses unverified PT rule for employee state → lock fails with blocker list (Task 10)

## File map (create unless noted)

```
LICENSE
README.md
package.json                 # npm workspaces: ["packages/*"]
docker-compose.yml
Dockerfile
.env.example
drizzle.config.ts
packages/payroll-engine/
  package.json
  src/index.ts
  src/types.ts
  src/computePayslip.ts
  src/loadRules.ts
  src/prorate.ts
  tests/*.test.ts
rules/
  pf/in-national.2024-04-01.yaml
  esi/in-national.2024-04-01.yaml
  pt/{state}.yaml            # one file per state/UT as added
  tds/in-national.2024-04-01.yaml
  lwf/{state}.yaml           # only where applicable
src/
  app/                       # Next.js routes
  lib/db/schema.ts
  lib/db/client.ts
  lib/auth/{password,session,rbac}.ts
  lib/vault.ts
  lib/audit.ts
  lib/email.ts
  lib/uploads.ts
  lib/payroll/runService.ts
  lib/payroll/exports.ts
uploads/                     # gitignored
docs/superpowers/...         # already present
```

---

### Task 1: Monorepo scaffold, Docker, Company + Auth foundation

**Files:**
- Create: `LICENSE`, `README.md`, `package.json`, `docker-compose.yml`, `Dockerfile`, `.env.example`, `drizzle.config.ts`, `src/lib/db/schema.ts`, `src/lib/db/client.ts`, `src/lib/auth/password.ts`, `src/lib/auth/session.ts`, `src/lib/auth/rbac.ts`, `src/app/setup/page.tsx`, `src/app/login/page.tsx`, `src/app/api/setup/route.ts`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`, `src/middleware.ts`
- Test: `src/lib/auth/password.test.ts`, `src/lib/auth/rbac.test.ts`

**Interfaces:**
- Produces: `hashPassword(plain: string): Promise<string>`, `verifyPassword(plain: string, hash: string): Promise<boolean>`
- Produces: `createSession(userId: string): Promise<string>` (session token), `requireUser(role?: Role | Role[]): Promise<User>`
- Produces: Drizzle tables `companies`, `users`, `sessions` with `users.role: 'owner'|'hr'|'manager'|'employee'`
- Produces: Company fields include `financialYearStartMonth: number` default `4`, `rulesVerifiedAt: Date | null`

- [ ] **Step 1: Write failing tests** for `hashPassword`/`verifyPassword` round-trip and `rbac.can(role, action)` matrix (owner all; manager cannot `vault:read` or `payroll:lock`)

- [ ] **Step 2: Run tests — expect FAIL** (`vitest run src/lib/auth`)

- [ ] **Step 3: Implement auth helpers, schema, setup+login API, Docker Compose (web+postgres), `.env.example` with `DATABASE_URL`, `ENCRYPTION_KEY`, `SESSION_SECRET`, `SMTP_*`, `COMPANY_NAME`**

- [ ] **Step 4: Run tests — expect PASS**; `docker compose up --build` serves setup wizard then login

- [ ] **Step 5: Commit** `feat: scaffold app with auth, company setup, and docker`

---

### Task 2: Audit log + vault encryption

**Files:**
- Create: `src/lib/vault.ts`, `src/lib/audit.ts`, `src/app/api/audit/route.ts` (owner/hr list)
- Modify: `src/lib/db/schema.ts` — add `audit_events`, `employee_vaults`
- Test: `src/lib/vault.test.ts`, `src/lib/audit.test.ts`

**Interfaces:**
- Consumes: `ENCRYPTION_KEY` (32-byte hex or base64)
- Produces: `encryptField(plaintext: string): string`, `decryptField(ciphertext: string): string` (AES-256-GCM, random IV prepended)
- Produces: `writeAudit({ actorId, action, entityType, entityId, before?, after? }): Promise<void>`
- Produces: `readVault(employeeId, actorId): Promise<VaultDto>` — decrypts and writes audit `vault:read`

- [ ] **Step 1: Write failing tests** — encrypt/decrypt round-trip; tampered ciphertext throws; `readVault` creates one audit row

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement vault + audit; never log plaintext secrets in `after` (store redacted markers for vault fields)**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: add encrypted vault and audit log`

---

### Task 3: Employee records, documents, salary structures

**Files:**
- Create: `src/app/(app)/employees/page.tsx`, `src/app/(app)/employees/[id]/page.tsx`, `src/app/api/employees/route.ts`, `src/app/api/employees/[id]/route.ts`, `src/app/api/employees/[id]/vault/route.ts`, `src/app/api/employees/[id]/documents/route.ts`, `src/app/api/employees/[id]/salary/route.ts`, `src/lib/employees/service.ts`
- Modify: `schema.ts` — `employees`, `documents`, `salary_structures`, `salary_components`
- Test: `src/lib/employees/service.test.ts`, `src/app/api/employees/rbac.test.ts`

**Interfaces:**
- Produces: `Employee` with `workState: string` (IN state code), `employmentType`, `joinDate`, `exitDate`, `managerId`
- Produces: `createEmployee(input, actor): Promise<Employee>`
- Produces: `getEmployeePublic(id)` (no vault/salary) vs `getEmployeeFull(id, actor)` (owner/hr only)
- Produces: salary structure with components `{ code, amount, kind: 'earning'|'deduction', taxable, partOfCtc, effectiveFrom, effectiveTo }`

- [ ] **Step 1: Write failing tests** — create employee requires joinDate+workState; manager calling vault route gets 403; full DTO never returned to manager

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement CRUD, document upload via `src/lib/uploads.ts` to `uploads/docs/`, salary structure APIs, empty-state CTA on directory**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: employee records, documents, and salary structures`

---

### Task 4: Recruitment — openings + public careers + applications

**Files:**
- Create: `src/app/(app)/recruitment/page.tsx`, `src/app/(app)/recruitment/openings/[id]/page.tsx`, `src/app/careers/page.tsx`, `src/app/careers/[slug]/page.tsx`, `src/app/api/openings/route.ts`, `src/app/api/careers/[slug]/apply/route.ts`, `src/lib/recruitment/openings.ts`, `src/lib/uploads.ts` (if not done), `src/lib/recruitment/apply.ts`
- Modify: `schema.ts` — `job_openings`, `applications`
- Test: `src/lib/recruitment/apply.test.ts`

**Interfaces:**
- Produces: Opening `{ slug, title, location, salaryRange, status: 'open'|'closed', description }`
- Produces: `submitApplication({ slug, name, email, phone, resumeFile }): Promise<{ applicationId }>`
- Pipeline stage on create: `applied`
- Upload: accept only PDF/DOC/DOCX; max 5_242_880 bytes; magic-byte sniff; store under `uploads/resumes/`

- [ ] **Step 1: Write failing tests** — apply to closed opening fails; `.exe` / bad magic bytes rejected; empty openings list returns empty array (careers shows “no openings”)

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement openings CRUD (hr/owner), public careers pages, apply API with rate limit (e.g. 5/hour/IP)**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: job openings and public careers applications`

---

### Task 5: Recruitment — pipeline, interviews, offers, hire

**Files:**
- Create: `src/app/(app)/recruitment/board/page.tsx`, `src/app/api/applications/[id]/stage/route.ts`, `src/app/api/applications/[id]/interviews/route.ts`, `src/app/api/applications/[id]/offer/route.ts`, `src/app/api/applications/[id]/hire/route.ts`, `src/lib/recruitment/pipeline.ts`, `src/lib/recruitment/hire.ts`, `src/lib/email.ts`
- Modify: `schema.ts` — `interviews`, `offers`; application `stage`
- Test: `src/lib/recruitment/hire.test.ts`, `src/lib/recruitment/pipeline.test.ts`

**Interfaces:**
- Stages: `applied` | `screening` | `interview` | `offer` | `hired` | `rejected` (terminal: hired|rejected)
- Produces: `advanceStage(applicationId, stage, actor)`
- Produces: `recordInterview({ applicationId, interviewerId, scheduledAt, feedback?, rating? })`
- Produces: `sendOffer(applicationId, terms)` — emails candidate; sets stage `offer`
- Produces: `hire(applicationId, actor): Promise<Employee>` — copies name/email/phone; creates employee; sets stage `hired`; starts onboarding checklist stub

- [ ] **Step 1: Write failing tests** — hire from non-offer stage fails; hire creates employee and sets `hired`; rejected cannot advance

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement pipeline board, interview feedback (manager+hr), offer email, hire**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: recruitment pipeline, offers, and hire-to-employee`

---

### Task 6: Leave policies, balances, requests, approvals

**Files:**
- Create: `src/app/(app)/leave/page.tsx`, `src/app/api/leave/policies/route.ts`, `src/app/api/leave/requests/route.ts`, `src/app/api/leave/requests/[id]/decide/route.ts`, `src/lib/leave/service.ts`
- Modify: `schema.ts` — `leave_policies`, `leave_balances`, `leave_requests`
- Test: `src/lib/leave/service.test.ts`

**Interfaces:**
- Produces: `requestLeave({ employeeId, policyId, from, to, reason })`
- Produces: `decideLeave(requestId, 'approved'|'rejected', actorId)` — manager of employee or hr/owner; on approve decrement balance; email employee
- Balance cannot go negative on approve

- [ ] **Step 1: Write failing tests** — approve with insufficient balance fails; non-manager of employee cannot approve; approve decrements days

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement policies, request UI, manager inbox, emails**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: leave policies, requests, and approvals`

---

### Task 7: Attendance calendar + CSV import + payable days

**Files:**
- Create: `src/app/(app)/attendance/page.tsx`, `src/app/api/attendance/route.ts`, `src/app/api/attendance/import/route.ts`, `src/app/api/attendance/freeze/route.ts`, `src/lib/attendance/service.ts`, `src/lib/attendance/csv.ts`
- Modify: `schema.ts` — `attendance_days`, `attendance_months` (`yearMonth`, `frozenAt`)
- Test: `src/lib/attendance/csv.test.ts`, `src/lib/attendance/service.test.ts`

**Interfaces:**
- Day status: `present` | `absent` | `half_day` | `leave` | `holiday` | `weekly_off` | `on_duty`
- Produces: `importCsv(file): Promise<{ upserted: number; errors: { line: number; message: string }[] }>`
- CSV columns: `employee_code,date,status`
- Produces: `freezeMonth(yearMonth: string): Promise<void>` — blocks further edits until unfreeze (hr/owner)
- Produces: `payableDays(employeeId, yearMonth): { days: number; gaps: string[] }`

- [ ] **Step 1: Write failing tests** — bad CSV row collected as error without aborting whole file; freeze blocks update; half_day counts 0.5

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement calendar UI, CSV import, freeze, payableDays**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: attendance calendar, CSV import, and month freeze`

---

### Task 8: Payroll engine — types, rule loader, PF/ESI/proration

**Files:**
- Create: entire `packages/payroll-engine/**`, `rules/pf/in-national.2024-04-01.yaml`, `rules/esi/in-national.2024-04-01.yaml`
- Test: `packages/payroll-engine/tests/prorate.test.ts`, `packages/payroll-engine/tests/pf-esi.test.ts`, `packages/payroll-engine/tests/loadRules.test.ts`

**Interfaces:**
- Produces types:
  ```ts
  type RuleMeta = { jurisdiction: string; effectiveFrom: string; effectiveTo?: string; sourceUrl: string; verifiedOn: string | null; tests: GoldenTest[] }
  type PayslipInput = { employee: { workState: string; joinDate: string; exitDate?: string }; yearMonth: string; payableDays: number; monthWorkingDays: number; structure: Component[]; taxDeclaration?: TaxDeclaration; ytdTds: number }
  type PayslipLine = { code: string; amount: number; kind: 'earning'|'deduction'|'employer' }
  type PayslipResult = { lines: PayslipLine[]; netPay: number; tds: number; blockers: string[]; ruleSnapshots: Record<string, unknown> }
  ```
- Produces: `loadRules(rulesDir, yearMonth, workState): LoadedRules` — throws/`blockers` if PT missing for state
- Produces: `prorate(amount, payableDays, monthWorkingDays): number`
- Produces: `computePayslip(input, rules): PayslipResult` — includes PF wage ceiling and ESI thresholds from rule file

- [ ] **Step 1: Write failing golden tests** from YAML `tests:` fixtures (at least one PF below ceiling, one above; one ESI eligible / ineligible)

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement loader + prorate + PF/ESI portions of `computePayslip`**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: payroll engine with PF, ESI, and rule loader`

---

### Task 9: Payroll engine — PT all states skeleton, LWF, TDS, F&F hooks

**Files:**
- Create: `rules/pt/*.yaml` for all states/UTs (unverified OK: `verifiedOn: null`), `rules/tds/in-national.2024-04-01.yaml`, `rules/lwf/*.yaml` where needed
- Modify: `packages/payroll-engine/src/computePayslip.ts`
- Test: `packages/payroll-engine/tests/pt.test.ts`, `packages/payroll-engine/tests/tds.test.ts`, `packages/payroll-engine/tests/missing-rule.test.ts`

**Interfaces:**
- PT selected by `workState` + month; missing file → blocker `"no PT rules for {state} effective {yearMonth}"`
- `verifiedOn: null` → blocker `"unverified rules for {state}"` (draft allowed; lock handled in app)
- TDS monthly estimate from annualised taxable pay − declared exemptions − slab rules; at least new/old regime flag on declaration
- Produces: `computeFullAndFinal(input, rules): PayslipResult` stub with notice pay / leave encashment / gratuity line hooks (gratuity formula in engine; enable when tenure ≥ 5 years)

- [ ] **Step 1: Write failing tests** — missing PT state blocker; unverified sets blocker string; sample MH/KA/GJ PT slabs match fixture nets; TDS smoke fixture

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Add rule files + PT/LWF/TDS/F&F in engine** (PT amounts may be approximate until CA verification; mark `verifiedOn: null`)

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: PT, LWF, TDS, and F&F hooks in payroll engine`

---

### Task 10: Payroll runs — draft, review, lock, adjustment, CA gate

**Files:**
- Create: `src/app/(app)/payroll/page.tsx`, `src/app/(app)/payroll/[id]/page.tsx`, `src/app/api/payroll/runs/route.ts`, `src/app/api/payroll/runs/[id]/calculate/route.ts`, `src/app/api/payroll/runs/[id]/lock/route.ts`, `src/lib/payroll/runService.ts`
- Modify: `schema.ts` — `payroll_runs`, `payroll_lines` (store full JSON snapshot of lines + ruleSnapshots); `companies.rulesVerifiedAt`
- Test: `src/lib/payroll/runService.test.ts`

**Interfaces:**
- Produces: `createDraft(yearMonth, actor): Promise<Run>` — fails if open draft exists for month
- Produces: `calculate(runId): Promise<Run>` — requires frozen attendance; builds inputs; calls engine; persists lines + blockers
- Produces: `lock(runId, actor): Promise<Run>` — fails if `!company.rulesVerifiedAt` OR any blocking incomplete employee OR unverified rule blockers remain; status → `locked`; triggers export generation
- Produces: `createAdjustment(sourceRunId, actor): Promise<Run>` — new draft linked to source; never mutates locked rows
- Update locked run fields → throw / 409

- [ ] **Step 1: Write failing tests** covering Review Focus items: missing PAN excluded on lock with reason; one draft per month; unverified rules block lock; mutate locked → error; adjustment creates new run

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement runService + payroll UI (exceptions list, lock button, unverified banner, mark-verified owner action)**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: payroll draft, lock, adjustments, and CA verification gate`

---

### Task 11: Exports — payslips PDF, bank CSV, PF ECR, ESI, PT, Form 24Q/16

**Files:**
- Create: `src/lib/payroll/exports.ts`, `src/lib/payroll/pdfPayslip.ts`, `src/lib/payroll/pdfForm16.ts`, `src/app/api/payroll/runs/[id]/exports/[type]/route.ts`, `src/app/(app)/filings/page.tsx`
- Test: `src/lib/payroll/exports.test.ts`

**Interfaces:**
- Produces: `generateExports(runId): Promise<void>` — writes under `uploads/exports/{runId}/`
- Types: `payslips` (per employee PDF), `bank_csv`, `pf_ecr`, `esi`, `pt_statement`, `form24q` (quarterly aggregate update), `form16` (FY-end; generate when requested for FY)
- Bank CSV columns: `beneficiary_name,account_number,ifsc,amount,narration`
- Download routes: owner/hr; bank export also owner (per spec owner emphasis) — allow owner+hr for all v1 unless product later restricts

- [ ] **Step 1: Write failing tests** — generateExports on locked run creates expected filenames; calling on draft throws; regenerating PDFs does not change stored netPay snapshot

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement exporters + filings hub downloads; email “payslip ready” on lock**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: payslip PDFs and statutory export files`

---

### Task 12: Employee self-service

**Files:**
- Create: `src/app/(app)/me/page.tsx`, `src/app/(app)/me/leave/page.tsx`, `src/app/(app)/me/attendance/page.tsx`, `src/app/(app)/me/payslips/page.tsx`, `src/app/(app)/me/tax/page.tsx`, `src/app/api/me/*/route.ts`, `src/lib/ess/taxDeclaration.ts`
- Test: `src/lib/ess/taxDeclaration.test.ts`

**Interfaces:**
- Employee can read own payslips (PDFs from exports), submit/update tax declaration for current FY, request leave (Task 6), view own attendance
- Cannot read other employees’ data (404/403)

- [ ] **Step 1: Write failing tests** — employee A cannot fetch B’s payslip; tax declaration persists and feeds engine input shape

- [ ] **Step 2: Run — expect FAIL**

- [ ] **Step 3: Implement ESS pages + APIs**

- [ ] **Step 4: Run — expect PASS**

- [ ] **Step 5: Commit** `feat: employee self-service for leave, payslips, and tax declarations`

---

### Task 13: CI, README install path, Acmy rollout checklist

**Files:**
- Create: `.github/workflows/ci.yml`, `docs/acmy-rollout.md`, update `README.md`
- CI: `vitest` for app lib + payroll-engine on every PR; fail if rule golden tests fail

**Interfaces:**
- `docs/acmy-rollout.md` checklist: verify rules for states in use → set `rulesVerifiedAt` → dry-run month vs manual payslips → first live lock

- [ ] **Step 1: Write CI workflow + rollout doc with the four checklist steps above**

- [ ] **Step 2: Run full `vitest` + `docker compose up` smoke (setup → employee → opening → apply → hire → leave → attendance freeze → draft → verify rules → lock → download exports)**

- [ ] **Step 3: Commit** `chore: CI and Acmy rollout checklist`

---

## Spec coverage (self-review)

| Spec area | Task(s) |
|---|---|
| Architecture / Docker / AGPL | 1, 13 |
| Roles + audit + vault | 1–3 |
| Employee + salary + documents | 3 |
| Recruitment E2E | 4–5 |
| Leave + attendance CSV | 6–7 |
| Engine + all-state rules + CA gate | 8–10 |
| Lock immutability + adjustments | 10 |
| Exports / filings | 11 |
| ESS + email notifications | 5, 6, 11, 12 |
| Acmy rollout | 13 |
| Out-of-scope items | omitted by design |

## Execution note

Tasks are sequential within a stage; Task 8–9 can start after Task 1 in parallel with Tasks 3–7 if staffing allows, but lock/export tasks need attendance + engine complete.
