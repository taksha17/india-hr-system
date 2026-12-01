# Hrify Productize Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the working India HR spine into the open-source product **Hrify** — marketable shell, role-aware IA, company adaptability, cleaner module layout, and buyer-critical payroll/invite gaps.

**Architecture:** Incremental productize on the existing Next.js 15 + Drizzle + `packages/payroll-engine` monorepo. UI/chrome and settings first; then lib folder convergence via moves + re-exports; then invites, YTD TDS, and F&F run kind. Single-company AGPL install unchanged.

**Tech Stack:** Next.js 15 App Router, TypeScript, Drizzle/Postgres, argon2, Vitest, Docker Compose, existing payroll-engine.

**Spec:** `docs/superpowers/specs/2026-12-01-hrify-productize-design.md` (parent statutory spine: `docs/superpowers/specs/2026-11-30-india-hr-system-design.md`)

## Global Constraints

- Product name in UI/docs/metadata: **Hrify**; repo folder may stay `india-hr-system`
- License AGPL-3.0-only; one company per install; no multi-tenant
- Keep `packages/payroll-engine` pure (no DB/network)
- Role shell must use existing `can(role, action)` — never show Pay/Filings/Settings to roles that lack those actions
- Vault plaintext never in logs/audit; retain export audit actions already shipped
- Do not break locked-run immutability or CA `rulesVerifiedAt` gate
- Avoid generic AI visual defaults (purple gradients, cream+terracotta serif); use Hrify CSS variables
- Prefer TDD; commit per task; no push unless asked

## Review Focus

- Employee role never sees Payroll/Filings/Settings nav entries (RBAC filter, not just page 403)
- Invite token cannot be reused after accept; expired token fails closed
- YTD TDS sums only **locked** prior months in the company FY for that employee (drafts ignored)
- F&F draft coexists with monthly draft for same YYYY-MM without unique-index collision
- Company accent/logo missing → Hrify defaults; never broken layout or unescaped CSS injection from accent

---

## File map (target)

| Area | Create / converge |
|---|---|
| Brand + shell | `src/app/globals.css`, `src/components/ui/*`, `src/components/shell/*`, `src/app/(app)/layout.tsx`, `src/app/(app)/page.tsx`, login/setup layouts |
| Settings | `src/lib/company/settings.ts`, `src/app/(app)/settings/**`, migration columns on `companies` |
| Modules | `src/lib/{people,hire,time,pay,ess,auth,company}/` with re-exports from old paths during move |
| Invites | `src/lib/auth/invites.ts`, `user_invites` table, `/invite/[token]`, settings users UI |
| Payroll gaps | `src/lib/pay/runService.ts` (or keep path + re-export): `sumYtdTds`, `createFullAndFinalDraft` |
| Docs | `README.md`, `docs/adapting.md` |

---

### Task 1: Hrify brand tokens, shell, role nav, dashboards

**Files:**
- Modify: `src/app/layout.tsx` (metadata title/description → Hrify)
- Modify: `src/app/globals.css` (Hrify CSS variables + shell/sidebar styles)
- Create: `src/components/shell/AppShell.tsx`, `src/components/shell/nav.ts`
- Modify: `src/app/(app)/layout.tsx` (use AppShell; drop flat link strip)
- Modify: `src/app/page.tsx` and/or `src/app/(app)/page.tsx` — role dashboard home
- Modify: `src/app/login/page.tsx`, `src/app/setup/page.tsx` — Hrify wordmark + shared auth chrome
- Test: `src/components/shell/nav.test.ts`

**Interfaces:**
- Consumes: `can(role, action)` from `@/lib/auth/rbac`; `getCurrentUser`, `getCompany`
- Produces: `navItemsFor(role: Role): { group: string; href: string; label: string }[]` filtered by RBAC; `AppShell` props `{ companyLegalName: string; user: { name: string; role: Role }; children }`

- [ ] **Step 1: Write failing nav filter tests**

```ts
import { describe, expect, it } from "vitest";
import { navItemsFor } from "./nav";

describe("navItemsFor", () => {
  it("hides Pay and Settings from employee", () => {
    const hrefs = navItemsFor("employee").map((i) => i.href);
    expect(hrefs).not.toContain("/payroll");
    expect(hrefs).not.toContain("/filings");
    expect(hrefs).not.toContain("/settings");
    expect(hrefs).toContain("/me");
  });

  it("shows Pay and Settings for owner", () => {
    const hrefs = navItemsFor("owner").map((i) => i.href);
    expect(hrefs).toEqual(
      expect.arrayContaining(["/employees", "/payroll", "/filings", "/settings", "/me"]),
    );
  });
});
```

- [ ] **Step 2: Run test — expect FAIL (module missing)**

Run: `npx vitest run src/components/shell/nav.test.ts`  
Expected: FAIL cannot find module

- [ ] **Step 3: Implement `navItemsFor` + `AppShell` + Hrify tokens + wire layouts/home**

Groups per spec: People, Hire, Time, Pay, Me, Settings. Home dashboard: owner/HR blockers glance (rulesVerifiedAt, links); manager/employee ESS shortcuts. Fonts: load one display + one body via `next/font` (not Inter/Roboto as sole stack).

- [ ] **Step 4: Run tests + typecheck**

Run: `npx vitest run src/components/shell/nav.test.ts && npm run typecheck`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/app/layout.tsx src/app/globals.css src/components/shell src/app/\(app\)/layout.tsx src/app/page.tsx src/app/login src/app/setup
git commit -m "feat: Hrify shell, brand tokens, and role-filtered nav"
```

---

### Task 2: Company settings + branding adaptability

**Files:**
- Modify: `src/lib/db/schema.ts` — add `displayName text`, `logoPath text`, `accentColor text` (nullable) on `companies`
- Create: migration under `drizzle/` via `npm run db:generate`
- Create: `src/lib/company/settings.ts` — `getCompanySettings`, `updateCompanySettings`
- Create: `src/app/api/settings/company/route.ts` (GET/PATCH, `company:manage`)
- Create: `src/app/(app)/settings/page.tsx` (+ branding form: display name, accent `#RRGGBB`, logo upload via existing uploads helper)
- Modify: shell/login to prefer `displayName ?? legalName`; apply accent as CSS variable when valid
- Test: `src/lib/company/settings.test.ts`

**Interfaces:**
- Consumes: `writeAudit`, `requireAction("company:manage")`, uploads API patterns from employees/docs
- Produces: `updateCompanySettings(actorId: string, input: { displayName?: string | null; accentColor?: string | null; legalName?: string; pan?: string | null; tan?: string | null; pfRegistration?: string | null; esiRegistration?: string | null; ptRegistration?: string | null; financialYearStartMonth?: number; smtp fields if already env-only stay env }): Promise<Company>`

Accent validation: allow `null` or `/^#[0-9A-Fa-f]{6}$/`; reject other strings with 400.

- [ ] **Step 1: Failing tests for accent validation + update audit**

```ts
it("rejects invalid accentColor", async () => {
  await expect(
    updateCompanySettings(OWNER, { accentColor: "red" }),
  ).rejects.toMatchObject({ status: 400 });
});

it("accepts #0A5C4F and persists displayName", async () => {
  const c = await updateCompanySettings(OWNER, {
    displayName: "Hrify Demo",
    accentColor: "#0A5C4F",
  });
  expect(c.displayName).toBe("Hrify Demo");
  expect(c.accentColor).toBe("#0A5C4F");
});
```

- [ ] **Step 2: Run — expect FAIL**

Run: `npx vitest run src/lib/company/settings.test.ts`

- [ ] **Step 3: Schema migration + settings service + API + Settings UI**

- [ ] **Step 4: `npm run db:migrate` (dev) + vitest + typecheck PASS**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: company settings and Hrify branding fields"
```

---

### Task 3: Module folder convergence

**Files:**
- Create dirs: `src/lib/people`, `src/lib/hire`, `src/lib/time`, `src/lib/pay`, `src/lib/company` (if not from T2), keep `src/lib/ess`, `src/lib/auth`
- Move implementations (git mv):  
  - `employees` → `people`  
  - `recruitment` → `hire`  
  - `leave` + `attendance` → `time` (subfiles OK)  
  - `payroll` → `pay`
- Leave thin re-export shims at old paths (`export * from "@/lib/people/..."`) so existing imports keep working this task
- Update a few high-traffic imports to new paths (API routes under matching domains) — no behavior change
- Test: run full `npm test` (no new product tests required beyond green suite)

**Interfaces:**
- Consumes: none new
- Produces: stable public entrypoints e.g. `@/lib/people`, `@/lib/hire`, `@/lib/time`, `@/lib/pay` (barrel or documented main modules)

- [ ] **Step 1: Move + shims; run `npm test` — must stay green (276+)**

- [ ] **Step 2: Fix any path breakages; `npm run typecheck`**

- [ ] **Step 3: Commit**

```bash
git commit -m "refactor: converge lib modules to people/hire/time/pay"
```

---

### Task 4: User invites

**Files:**
- Modify: `src/lib/db/schema.ts` — `user_invites` table: `id`, `email`, `name`, `role`, `tokenHash`, `expiresAt`, `acceptedAt`, `createdBy`, `createdAt`
- Create: migration
- Create: `src/lib/auth/invites.ts` — `createInvite`, `acceptInvite`
- Create: `src/app/api/settings/invites/route.ts` (POST, `users:manage`)
- Create: `src/app/api/invite/[token]/route.ts` (GET metadata, POST accept)
- Create: `src/app/invite/[token]/page.tsx` — set password form
- Modify: settings UI — invite form (email, name, role)
- Test: `src/lib/auth/invites.test.ts`

**Interfaces:**
- Consumes: `hashPassword`, `sendMail`, `writeAudit`, `can(..., "users:manage")`
- Produces:
  - `createInvite(actor: {id:string;role:Role}, input: { email: string; name: string; role: Role }): Promise<{ id: string; acceptPath: string }>`  
    — raw token only in email/URL, store hash; expiry 7 days; role cannot be `owner` via invite
  - `acceptInvite(rawToken: string, password: string): Promise<{ userId: string }>`  
    — creates user, sets `acceptedAt`, rejects reused/expired/unknown token

- [ ] **Step 1: Failing tests — create + accept + reuse fails**

```ts
it("accepts a valid invite once", async () => {
  const { acceptPath } = await createInvite(owner, {
    email: "hr@example.com",
    name: "Pat HR",
    role: "hr",
  });
  const token = acceptPath.split("/").pop()!;
  const first = await acceptInvite(token, "Str0ng-Passw0rd!");
  expect(first.userId).toBeTruthy();
  await expect(acceptInvite(token, "Str0ng-Passw0rd!")).rejects.toMatchObject({
    status: 410,
  });
});

it("rejects inviting role owner", async () => {
  await expect(
    createInvite(owner, { email: "x@y.z", name: "X", role: "owner" }),
  ).rejects.toMatchObject({ status: 400 });
});
```

- [ ] **Step 2: Run — FAIL**

- [ ] **Step 3: Implement schema, service, routes, UI; sendMail with accept link**

- [ ] **Step 4: vitest invites + typecheck PASS**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: user invite links for Hrify"
```

---

### Task 5: YTD TDS + full-and-final run path

**Files:**
- Modify: `src/lib/db/schema.ts` — `payroll_run_kind` enum `monthly | full_and_final | adjustment`; column `kind` default `monthly`; optional `targetEmployeeId` for F&F; change open-draft unique index to `(yearMonth, kind)` where `status = 'draft'`
- Create: migration
- Modify: `src/lib/pay/runService.ts` (or `src/lib/payroll/runService.ts` + re-export):
  - `sumYtdTds(employeeId, yearMonth, fyStartMonth, client): Promise<number>`
  - `calculate` passes `ytdTds: await sumYtdTds(...)` instead of `0`
  - `createFullAndFinalDraft(input, actor)` + `calculate` branch using `computeFullAndFinal` when `run.kind === 'full_and_final'`
- Modify: payroll UI — “Full & final” action from employee exit / payroll page
- Test: `src/lib/pay/runService.ytd.test.ts`, extend lock/calculate tests for F&F

**Interfaces:**
- Consumes: `computePayslip`, `computeFullAndFinal`, `monthsInFinancialYear` / FY helpers from `pdfForm16` (or shared `src/lib/pay/fy.ts` if extracted)
- Produces:
  - `sumYtdTds(employeeId: string, yearMonth: string, fyStartMonth: number, client?: DbClient): Promise<number>` — sum TDS line amounts from **locked** runs in FY months **strictly before** `yearMonth` for that employee (excluded lines skipped)
  - `createFullAndFinalDraft(actor, { yearMonth, employeeId, noticePay?: number, leaveEncashment?: number }): Promise<PayrollRunDto>` — kind `full_and_final`; stores F&F inputs on the single payroll line blockers/meta or a jsonb `ffInputs` on the run (pick one; document in Interfaces of commit)

- [ ] **Step 1: Failing tests**

```ts
it("sumYtdTds ignores drafts and sums locked prior months", async () => {
  // seed locked Apr TDS 100, draft May TDS 999, query for June → 100
  await expect(sumYtdTds(EMP, "2026-06", 4)).resolves.toBe(100);
});

it("allows F&F draft alongside monthly draft for same month", async () => {
  await createDraft("2026-06", hr);
  const ff = await createFullAndFinalDraft(hr, {
    yearMonth: "2026-06",
    employeeId: EMP,
    noticePay: 1000,
  });
  expect(ff.kind).toBe("full_and_final");
});
```

- [ ] **Step 2: Run — FAIL**

- [ ] **Step 3: Migration + implement sumYtdTds, wire calculate, F&F create/calculate/UI**

- [ ] **Step 4: `npx vitest run src/lib/pay src/lib/payroll` + typecheck PASS**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: wire YTD TDS and full-and-final payroll runs"
```

---

### Task 6: OSS docs + adapting guide

**Files:**
- Modify: `README.md` — Hrify product framing, Compose quickstart, link adapting + sample rollout
- Create: `docs/adapting.md` — branding/settings, rules YAML, module map (`people/hire/time/pay/ess`), invite flow, encryption key warning
- Modify: `docs/acmy-rollout.md` — one-line note that it is a sample adopter checklist for Hrify
- Test: none automated — manually verify links resolve in repo

- [ ] **Step 1: Write README + adapting.md per spec §8**

- [ ] **Step 2: Sanity grep that old “India HR System” user-facing title is gone from `src/app/layout.tsx` metadata**

- [ ] **Step 3: Commit**

```bash
git commit -m "docs: Hrify README and adapting guide"
```

---

## Self-review notes

- Spec §4 shell/nav/dashboard → Task 1  
- Spec §5 branding/settings → Task 2  
- Spec §6 module layout → Task 3  
- Spec §7 invites / YTD / F&F → Tasks 4–5  
- Spec §8 docs → Task 6  
- Review Focus items pinned to Tasks 1, 4, 5, 2 tests  
- Engine goldens untouched unless import paths require it  
