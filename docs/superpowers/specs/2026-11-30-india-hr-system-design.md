# India HR System — Design Spec

**Date:** 2026-11-30  
**Status:** Draft for review  
**License:** AGPL-3.0  
**Repo:** New repository, separate from `acmy-website`  
**Working title:** india-hr-sme

## 1. Intent

Build a free, self-hosted HR and payroll system for Indian SMEs (under 50 employees). First production user is Acmy System (1–9 people). The product must run end-to-end statutory payroll correctly for every Indian state and union territory, and include recruitment from public application through hire.

This is not a multi-tenant SaaS. One company per installation.

## 2. Decisions (locked)

| Topic | Choice |
|---|---|
| Payroll depth | Full statutory from first release: PF, ESI, professional tax, LWF where applicable, TDS, Form 16, filing export files |
| Jurisdictions | All states and union territories |
| Tenancy | Single-company install, self-hosted |
| First adopter | Acmy (1–9 employees) |
| License | AGPL-3.0 |
| Architecture | One Next.js app + separately tested payroll engine package (Approach A) |
| Recruitment | In first release, built early — right after employee records |

## 3. Architecture

Five parts in one monorepo:

| Part | Responsibility |
|---|---|
| Web app | Next.js (App Router) + TypeScript: UI, API, auth, four logged-in roles |
| Payroll engine | Pure TypeScript package: salary, PF, ESI, PT, LWF, TDS, gratuity, bonus, F&F. No DB, no network |
| Rule files | Versioned YAML/JSON per rule per jurisdiction, with effective dates, official source, verified-on date, and golden tests |
| Database | PostgreSQL + migrations |
| Exports | Payslip PDFs, bank transfer CSV, PF ECR, ESI file, PT statement, Form 24Q data, Form 16 |

### Monthly payroll flow

1. HR freezes attendance and approved leave for the month → payable days per employee.
2. Engine loads salary structures, attendance, tax declarations, prior TDS, and rule files effective for that month and each employee’s work state.
3. Draft run: one line per employee (earnings, deductions, employer contributions, net, TDS).
4. HR reviews exceptions (missing PAN, zero days, mid-month join/exit, unverified rules).
5. HR fixes inputs and recalculates if needed.
6. Lock: immutable snapshot; generates payslips, bank file, PF/ESI/PT artefacts, updates Form 24Q data.
7. Pay and file outside the app (bank upload, EPFO / ESIC / income-tax portals).
8. Mistakes after lock → new adjustment run for that month; never edit a locked run.

Mid-month joiners and leavers are prorated on payable days. Full-and-final settlement is a special run type on exit (notice pay, leave encashment, gratuity where due, recoveries).

### Public surface

The careers listing and application form are the only unauthenticated surfaces. They get spam protection, strict resume upload checks, and zero access to employee data.

### Installation

Docker Compose: web + PostgreSQL (+ optional reverse proxy). One env file: company name, encryption key, SMTP, secrets.

## 4. Delivery stages (first release)

| # | Stage |
|---|-------|
| 1 | Foundation (auth, company setup, roles, audit, Docker) |
| 2 | Employee records (profiles, vault, documents, salary structures, onboarding/exit) |
| 3 | Recruitment (openings, careers page, pipeline, interviews, offers, hire → employee) |
| 4 | Leave and attendance (policies, balances, approvals, calendar, CSV import) |
| 5 | Payroll (monthly run, lock, exports, tax filings artefacts) |
| 6 | Employee self-service (payslips, leave, attendance, tax declarations) |
| 7 | Acmy rollout (CA rule verification, first live month) |

## 5. Roles

| Role | Can do |
|---|---|
| **Owner** | Everything, including company settings, bank export download, deleting draft payroll runs |
| **HR** | Employees, documents, recruitment, leave policies, attendance corrections, draft and lock payroll, generate filings |
| **Manager** | Team leave approvals, interview feedback, team attendance. **No** salary, bank, Aadhaar, or PAN |
| **Employee** | Own profile, leave, payslips, tax declarations, own attendance corrections |
| **Applicant** (no login) | Apply on the public careers page only |

Every view or change of vault fields writes an audit event.

## 6. Data model

**Company** — legal name, GSTIN, PAN, TAN, PF / ESI / PT registration numbers, registered address, states where people work, financial year start (default 1 April), leave year, branding for letters and payslips.

**Employee** — personal details, work email, department, designation, joining and exit dates, reporting manager, work location and state (drives PT and holiday calendar), employment type (full-time, part-time, intern, contractor).

**Sensitive vault** (encrypted at rest) — Aadhaar, PAN, UAN, bank account and IFSC, nominee. Role-gated and audited.

**Documents** — uploaded files with type, expiry, uploader.

**Salary structure** — components (basic, HRA, special allowance, employer PF, etc.), each marked earning/deduction, taxable or not, CTC or not, with effective-from / effective-to.

**Attendance day** — one row per person per day: present, absent, half-day, leave, holiday, weekly off, on-duty. Sources in v1: manual entry and CSV import.

**Leave** — policy types, balances, request and approval trail.

**Recruitment** — job opening → application → pipeline stage → interview → offer → hire (creates employee and starts onboarding; no retyping).

**Payroll run** — month, status (`draft` | `locked`), totals, per-employee lines. Locked runs are immutable; mistakes become adjustment runs.

**Statutory rule** — versioned file: jurisdiction, effective dates, source URL, verified-on, golden test cases.

**Audit event** — who, when, action, entity, before/after for sensitive fields.

### Relationships that matter

- Employee **work state** selects PT slabs and holiday calendar.
- **Hire** from recruitment copies candidate data into a new employee; applications are never orphaned without a terminal stage.
- A **payroll line** belongs to exactly one run and one employee; payslips and filing rows are derived from that line, not hand-edited.

## 7. Screens

### Owner / HR

- Company setup wizard (legal details, registrations, states, FY)
- Employee directory, profile, documents, salary structure
- Recruitment board (openings, pipeline kanban, interviews, offers)
- Leave policies and balances
- Attendance calendar + CSV import
- Payroll: create month → draft → review → lock → downloads
- Filings hub: PF ECR, ESI, PT, Form 24Q / Form 16
- Audit log

### Manager

- Team leave inbox
- Team attendance
- Interview feedback on assigned candidates

### Employee (self-service)

- Profile and documents
- Leave apply / balances
- Attendance
- Payslips and Form 16
- Tax declaration for TDS

### Public

- `/careers` — open roles
- `/careers/[slug]` — role detail + apply (resume upload)

## 8. Tech stack and security

| Layer | Choice |
|---|---|
| App | Next.js App Router + TypeScript |
| DB | PostgreSQL |
| Auth | Session cookies; passwords with bcrypt or argon2; invite links for employees |
| Files | Local disk in Compose (resumes, payslips, docs); S3-compatible optional later |
| PDF | Server-side payslip and Form 16 generation |
| Engine | Isolated TS package; pure functions; unit-tested against golden payslips |

**Security**

- Install-time encryption key for vault fields
- Role checks on every API route
- Audit log for create/update/lock/export and vault views
- HTTPS via reverse proxy (documented with Caddy or nginx)
- Careers uploads: type/size limits, malware-safe storage path, no execute permissions

**Statutory rules**

- Versioned rule files in git, not hard-coded in UI
- Engine selects rules by employee work state + payroll month
- Law change = new versioned file; locked runs keep the snapshot they used
- CA verification gate before first live pay: until marked verified, runs stay clearly **draft / unverified**
- CI runs engine tests against sample payslips on every rule change

## 9. Notifications (v1)

Email only: leave approved/rejected, payslip ready, offer sent. WhatsApp/SMS deferred.

## 10. Error handling and empty states

**Must handle cleanly**

- Missing statutory setup or unverified rules → block **lock**, allow draft with blocker list
- Incomplete employee (no PAN / state / salary structure / join date) → exclude from lock with per-row reason
- Attendance gaps → warn before draft; HR confirms or fills
- Mid-month join/exit and F&F called out on review
- One open draft per month; lock is transactional
- File write failures are retryable; numeric snapshot of a locked run survives PDF regenerate
- Missing rule for state + month → hard fail that line with an explicit message

**First-run / empty**

- Fresh install → setup wizard
- No employees → CTA to add or CSV import
- No openings → careers shows “no openings”
- No payroll → “Create first run” after attendance freeze
- Unverified-rules banner until CA checklist is done

## 11. Out of scope for v1

- Multi-company / SaaS tenancy
- Biometric device sync (CSV only)
- Native mobile apps
- Built-in EPFO / ESIC / IT portal filing (export files only)
- WhatsApp / SMS gateways
- Advanced ATS (assessments, job-board syndication)
- Performance reviews / OKRs
- Expense / reimbursement workflows
- Contractors as a first-class parallel payroll track (employment type may exist on the employee record; contractor-specific statutory flows are deferred)
- Auto bank API payouts

## 12. Acceptance bar

A company with fewer than 50 people in India can, on one Docker Compose install:

1. Publish a job and receive applications  
2. Hire into an employee record  
3. Track leave and attendance  
4. Run one full statutory payroll month  
5. Lock the run  
6. Download payslips and PF / ESI / PT / TDS artefacts  

## 13. Testing strategy

- Payroll engine: pure unit tests + golden payslip fixtures per major state rule set
- Rule PRs: CI must pass golden tests before merge
- API: role-based access tests (manager cannot read vault/salary)
- Lock immutability: attempt to mutate locked run must fail
- Careers: upload validation and rate limiting tests
- Manual: CA-reviewed sample month for Acmy before first live lock

## 14. Acmy rollout note

Before Acmy’s first live payroll: complete CA verification of rule files for states in use, run a parallel dry month against existing manual payslips, then lock the first real month.
