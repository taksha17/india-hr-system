# Acmy rollout checklist

> Sample adopter checklist for **Hrify** (shaped around Acmy System). Use it as a template for any first production install.

First production install for Acmy System (1–9 employees). Complete every step before the first live payroll lock. Until `companies.rulesVerifiedAt` is set, the app blocks lock and shows an unverified banner.

## Prerequisites

- [ ] Docker Compose install is running (`README.md` → Quickstart)
- [ ] Company setup wizard completed (owner account created)
- [ ] Employees, salary structures, leave policies, and attendance workflow ready for one full month

## Checklist

### 1. Verify rules for states in use

- [ ] List work states for every active employee (e.g. KA, MH, GJ)
- [ ] Open the corresponding rule YAML under `rules/` (`pf/`, `esi/`, `pt/`, `lwf/`, `tds/`)
- [ ] Have a CA review effective dates, rates, slabs, and golden fixtures against official sources
- [ ] Confirm CI green: `npm test` (includes payroll-engine golden tests for PF, ESI, PT, TDS)

### 2. Set `rulesVerifiedAt`

- [ ] Owner signs in and marks statutory rules as CA-verified (Payroll UI or `POST /api/payroll/rules/verify`)
- [ ] Confirm `companies.rules_verified_at` is set and the unverified banner is gone
- [ ] Do not set this until step 1 is complete for every state in use

### 3. Dry-run month vs manual payslips

- [ ] Freeze attendance for a past month that already has manual payslips
- [ ] Create a draft payroll run, calculate, and review lines + blockers
- [ ] Compare net pay, PF, ESI, PT, LWF, and TDS to the manual payslips employee by employee
- [ ] Resolve mismatches (salary inputs, attendance days, or rule files) before going live
- [ ] Keep this run unlocked (or discard); it is validation only

### 4. First live lock

- [ ] Freeze attendance for the first live payroll month
- [ ] Create draft → calculate → clear all blocking issues
- [ ] Owner locks the run (requires `rulesVerifiedAt`)
- [ ] Download exports / filing artefacts and archive payslips
- [ ] Confirm locked run is immutable; any correction uses an adjustment run

## Notes

- Law changes ship as new versioned rule files; locked runs keep the snapshot they used.
- Re-verify with a CA when Acmy adds employees in a new state or when rule YAML is updated for states in use.
