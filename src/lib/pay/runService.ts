import path from "node:path";
import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { computePayslip, loadRules, type Component, type PayslipLine } from "@india-hr/payroll-engine";
import { writeAudit } from "@/lib/audit";
import { can, type Role } from "@/lib/auth/rbac";
import { getMonthStatus, payableDays } from "@/lib/time/attendance/service";
import { getDb, schema, type DbClient } from "@/lib/db/client";
import { decryptField } from "@/lib/vault";
import { getTaxDeclarationForPayroll } from "@/lib/ess/taxDeclaration";
import { generateExports } from "./exports";

export type Actor = { id: string; role: Role };

export class PayrollValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "PayrollValidationError";
  }
}
export class PayrollAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "PayrollAccessError";
  }
}
export class PayrollNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "PayrollNotFoundError";
  }
}
export class PayrollConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "PayrollConflictError";
  }
}
export class PayrollLockedError extends Error {
  readonly status = 409;
  constructor(message = "Payroll run is locked and immutable") {
    super(message);
    this.name = "PayrollLockedError";
  }
}

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const INCOMPLETE_BLOCKERS = [
  "missing PAN",
  "missing work state",
  "missing salary structure",
  "missing join date",
] as const;

export type PayrollLineDto = {
  id: string;
  runId: string;
  employeeId: string;
  payableDays: string;
  netPay: string;
  linesJson: PayslipLine[];
  ruleSnapshots: Record<string, unknown>;
  blockers: string[];
  excluded: boolean;
  exclusionReason: string | null;
};

export type PayrollRunDto = {
  id: string;
  yearMonth: string;
  status: "draft" | "locked";
  sourceRunId: string | null;
  lockedAt: Date | null;
  lockedBy: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  lines?: PayrollLineDto[];
};

function assertYearMonth(yearMonth: string): string {
  if (!YEAR_MONTH.test(yearMonth)) {
    throw new PayrollValidationError("yearMonth must be YYYY-MM");
  }
  return yearMonth;
}

function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

function money(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function rulesDir(): string {
  return path.join(process.cwd(), "rules");
}

function isUnverifiedBlocker(b: string): boolean {
  return /^unverified rules for /.test(b) || /^no PT rules for /.test(b);
}

function incompleteReason(blockers: string[]): string | null {
  for (const known of INCOMPLETE_BLOCKERS) {
    if (blockers.some((b) => b === known || b.toLowerCase().includes(known.toLowerCase()))) {
      return known;
    }
  }
  return null;
}

async function assertDraftAction(actor: Actor): Promise<void> {
  if (!can(actor.role, "payroll:draft")) throw new PayrollAccessError();
}

async function assertLockAction(actor: Actor): Promise<void> {
  if (!can(actor.role, "payroll:lock")) throw new PayrollAccessError();
}

function toRunDto(row: typeof schema.payrollRuns.$inferSelect): PayrollRunDto {
  return {
    id: row.id,
    yearMonth: row.yearMonth,
    status: row.status,
    sourceRunId: row.sourceRunId,
    lockedAt: row.lockedAt,
    lockedBy: row.lockedBy,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toLineDto(row: typeof schema.payrollLines.$inferSelect): PayrollLineDto {
  return {
    id: row.id,
    runId: row.runId,
    employeeId: row.employeeId,
    payableDays: String(row.payableDays),
    netPay: String(row.netPay),
    linesJson: (row.linesJson ?? []) as PayslipLine[],
    ruleSnapshots: (row.ruleSnapshots ?? {}) as Record<string, unknown>,
    blockers: (row.blockers ?? []) as string[],
    excluded: row.excluded,
    exclusionReason: row.exclusionReason,
  };
}

async function loadRun(runId: string, client: DbClient = getDb()) {
  const [row] = await client
    .select()
    .from(schema.payrollRuns)
    .where(eq(schema.payrollRuns.id, runId))
    .limit(1);
  if (!row) throw new PayrollNotFoundError("Payroll run not found");
  return row;
}

async function loadLines(runId: string, client: DbClient = getDb()): Promise<PayrollLineDto[]> {
  const rows = await client
    .select()
    .from(schema.payrollLines)
    .where(eq(schema.payrollLines.runId, runId))
    .orderBy(asc(schema.payrollLines.employeeId));
  return rows.map(toLineDto);
}

async function getRunWithLines(runId: string, client: DbClient = getDb()): Promise<PayrollRunDto> {
  const run = toRunDto(await loadRun(runId, client));
  run.lines = await loadLines(runId, client);
  return run;
}

/** Structure effective on the last day of yearMonth (or still open). */
function structureCoversMonth(
  effectiveFrom: string,
  effectiveTo: string | null,
  yearMonth: string,
): boolean {
  const monthEnd = `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, "0")}`;
  if (effectiveFrom > monthEnd) return false;
  if (effectiveTo && effectiveTo < `${yearMonth}-01`) return false;
  return true;
}

const PF_WAGE_CODES = new Set(["BASIC", "DA", "BASIC_PAY", "DEARNESS_ALLOWANCE"]);
const ESI_SKIP_CODES = new Set(["REIMBURSEMENT", "BONUS"]);

function toEngineComponents(
  comps: { code: string; amount: string; kind: "earning" | "deduction" }[],
): Component[] {
  return comps.map((c) => {
    const code = c.code.toUpperCase();
    const kind = c.kind;
    const amount = Number(c.amount);
    if (kind === "earning") {
      return {
        code: c.code,
        amount,
        kind,
        pfWage: PF_WAGE_CODES.has(code) || code.includes("BASIC"),
        esiWage: !ESI_SKIP_CODES.has(code),
      };
    }
    return { code: c.code, amount, kind };
  });
}

async function readPanPlain(
  employeeId: string,
  client: DbClient,
): Promise<string | null> {
  const [vault] = await client
    .select({ panEnc: schema.employeeVaults.panEnc })
    .from(schema.employeeVaults)
    .where(eq(schema.employeeVaults.employeeId, employeeId))
    .limit(1);
  if (!vault?.panEnc) return null;
  try {
    const pan = decryptField(vault.panEnc).trim();
    return pan || null;
  } catch {
    return null;
  }
}

/** Create an open draft for yearMonth. Fails if one already exists. */
export async function createDraft(yearMonth: string, actor: Actor): Promise<PayrollRunDto> {
  await assertDraftAction(actor);
  assertYearMonth(yearMonth);
  const db = getDb();

  const [existing] = await db
    .select()
    .from(schema.payrollRuns)
    .where(and(eq(schema.payrollRuns.yearMonth, yearMonth), eq(schema.payrollRuns.status, "draft")))
    .limit(1);
  if (existing) {
    throw new PayrollConflictError(`An open draft already exists for ${yearMonth}`);
  }

  const [row] = await db
    .insert(schema.payrollRuns)
    .values({
      yearMonth,
      status: "draft",
      createdBy: actor.id,
    })
    .returning();

  await writeAudit({
    actorId: actor.id,
    action: "payroll:create_draft",
    entityType: "payroll_run",
    entityId: row!.id,
    after: { yearMonth, status: "draft" },
  });

  return toRunDto(row!);
}

/**
 * Recalculate all employee lines for a draft run. Requires frozen attendance.
 * Incomplete employees get blockers (e.g. missing PAN) but remain on the draft.
 * Line delete + re-insert + run touch share one transaction so a crash cannot
 * leave an empty/partial draft.
 */
export async function calculate(runId: string, actor: Actor): Promise<PayrollRunDto> {
  await assertDraftAction(actor);
  const db = getDb();
  const run = await loadRun(runId, db);
  if (run.status === "locked") throw new PayrollLockedError();

  const month = await getMonthStatus(run.yearMonth);
  if (!month.frozenAt) {
    throw new PayrollValidationError(
      `Attendance for ${run.yearMonth} must be frozen before calculating payroll`,
    );
  }

  const monthEnd = `${run.yearMonth}-${String(daysInMonth(run.yearMonth)).padStart(2, "0")}`;
  const employees = await db
    .select()
    .from(schema.employees)
    .where(
      and(
        lte(schema.employees.joinDate, monthEnd),
        or(isNull(schema.employees.exitDate), gte(schema.employees.exitDate, `${run.yearMonth}-01`)),
      ),
    )
    .orderBy(asc(schema.employees.employeeCode));

  const structures = await db.select().from(schema.salaryStructures);
  const components = await db.select().from(schema.salaryComponents);
  const compsByStructure = new Map<string, typeof components>();
  for (const c of components) {
    const list = compsByStructure.get(c.structureId) ?? [];
    list.push(c);
    compsByStructure.set(c.structureId, list);
  }

  const workingDays = daysInMonth(run.yearMonth);
  type PendingLine = {
    runId: string;
    employeeId: string;
    payableDays: string;
    netPay: string;
    linesJson: PayslipLine[];
    ruleSnapshots: Record<string, unknown>;
    blockers: string[];
    excluded: boolean;
    exclusionReason: null;
  };
  const pending: PendingLine[] = [];

  for (const emp of employees) {
    const blockers: string[] = [];
    if (!emp.joinDate) blockers.push("missing join date");
    if (!emp.workState) blockers.push("missing work state");

    const pan = await readPanPlain(emp.id, db);
    if (!pan) blockers.push("missing PAN");

    const empStructures = structures
      .filter((s) => s.employeeId === emp.id)
      .filter((s) => structureCoversMonth(s.effectiveFrom, s.effectiveTo, run.yearMonth))
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));

    const structure = empStructures[0];
    const comps = structure ? compsByStructure.get(structure.id) ?? [] : [];
    if (!structure || comps.length === 0) {
      blockers.push("missing salary structure");
    }

    const payable = await payableDays(emp.id, run.yearMonth);
    let linesJson: PayslipLine[] = [];
    let ruleSnapshots: Record<string, unknown> = {};
    let netPay = 0;

    if (structure && comps.length > 0 && emp.workState && emp.joinDate) {
      const rules = loadRules(rulesDir(), run.yearMonth, emp.workState);
      blockers.push(...rules.blockers);
      const taxDeclaration = await getTaxDeclarationForPayroll(emp.id, run.yearMonth);
      const result = computePayslip(
        {
          employee: {
            workState: emp.workState,
            joinDate: emp.joinDate,
            exitDate: emp.exitDate ?? undefined,
          },
          yearMonth: run.yearMonth,
          payableDays: payable.days,
          monthWorkingDays: workingDays,
          structure: toEngineComponents(
            comps.map((c) => ({
              code: c.code,
              amount: String(c.amount),
              kind: c.kind,
            })),
          ),
          taxDeclaration,
          ytdTds: 0,
        },
        rules,
      );
      linesJson = result.lines;
      ruleSnapshots = result.ruleSnapshots;
      netPay = result.netPay;
      for (const b of result.blockers) {
        if (!blockers.includes(b)) blockers.push(b);
      }
    }

    pending.push({
      runId,
      employeeId: emp.id,
      payableDays: money(payable.days),
      netPay: money(netPay),
      linesJson,
      ruleSnapshots,
      blockers,
      excluded: false,
      exclusionReason: null,
    });
  }

  await db.transaction(async (tx) => {
    await tx.delete(schema.payrollLines).where(eq(schema.payrollLines.runId, runId));
    for (const row of pending) {
      await tx.insert(schema.payrollLines).values(row);
    }
    await tx
      .update(schema.payrollRuns)
      .set({ updatedAt: new Date() })
      .where(eq(schema.payrollRuns.id, runId));
    await writeAudit(
      {
        actorId: actor.id,
        action: "payroll:calculate",
        entityType: "payroll_run",
        entityId: runId,
        after: { employeeCount: employees.length },
      },
      tx,
    );
  });

  return getRunWithLines(runId, db);
}

/**
 * Lock a draft run. Fails if company rules are unverified, or any line still
 * has unverified/missing statutory rule blockers. Incomplete employees
 * (missing PAN etc.) are excluded with a reason instead of blocking lock.
 */
export async function lock(runId: string, actor: Actor): Promise<PayrollRunDto> {
  await assertLockAction(actor);
  const db = getDb();

  const locked = await db.transaction(async (tx) => {
    const run = await loadRun(runId, tx);
    if (run.status === "locked") throw new PayrollLockedError("Payroll run is already locked");

    const [company] = await tx.select().from(schema.companies).limit(1);
    if (!company?.rulesVerifiedAt) {
      throw new PayrollValidationError(
        "Statutory rules have not been CA-verified (company.rulesVerifiedAt is unset)",
      );
    }

    const lines = await tx
      .select()
      .from(schema.payrollLines)
      .where(eq(schema.payrollLines.runId, runId));

    const statutoryBlockers: string[] = [];
    for (const line of lines) {
      const blockers = (line.blockers ?? []) as string[];
      for (const b of blockers) {
        if (isUnverifiedBlocker(b) && !statutoryBlockers.includes(b)) {
          statutoryBlockers.push(b);
        }
      }
    }
    if (statutoryBlockers.length > 0) {
      throw new PayrollValidationError(
        `Cannot lock: unverified or missing statutory rules — ${statutoryBlockers.join("; ")}`,
      );
    }

    for (const line of lines) {
      const blockers = (line.blockers ?? []) as string[];
      const reason = incompleteReason(blockers);
      if (reason) {
        await tx
          .update(schema.payrollLines)
          .set({
            excluded: true,
            exclusionReason: reason,
            netPay: "0.00",
            updatedAt: new Date(),
          })
          .where(eq(schema.payrollLines.id, line.id));
      }
    }

    const now = new Date();
    await tx
      .update(schema.payrollRuns)
      .set({
        status: "locked",
        lockedAt: now,
        lockedBy: actor.id,
        updatedAt: now,
      })
      .where(eq(schema.payrollRuns.id, runId));

    await writeAudit(
      {
        actorId: actor.id,
        action: "payroll:lock",
        entityType: "payroll_run",
        entityId: runId,
        after: { status: "locked", lockedAt: now.toISOString() },
      },
      tx,
    );

    return getRunWithLines(runId, tx);
  });

  // After commit — Task 11 I/O must not hold or abort the lock transaction.
  // Email fires on first successful export (marker); regen after failure still notifies.
  await generateExports(runId, { actorId: actor.id });
  return locked;
}

/** New draft linked to a locked source; never mutates the locked rows. */
export async function createAdjustment(sourceRunId: string, actor: Actor): Promise<PayrollRunDto> {
  await assertDraftAction(actor);
  const db = getDb();
  const source = await loadRun(sourceRunId, db);
  if (source.status !== "locked") {
    throw new PayrollValidationError("Adjustments can only be created from a locked run");
  }

  const [existing] = await db
    .select()
    .from(schema.payrollRuns)
    .where(
      and(eq(schema.payrollRuns.yearMonth, source.yearMonth), eq(schema.payrollRuns.status, "draft")),
    )
    .limit(1);
  if (existing) {
    throw new PayrollConflictError(`An open draft already exists for ${source.yearMonth}`);
  }

  const [row] = await db
    .insert(schema.payrollRuns)
    .values({
      yearMonth: source.yearMonth,
      status: "draft",
      sourceRunId: source.id,
      createdBy: actor.id,
    })
    .returning();

  await writeAudit({
    actorId: actor.id,
    action: "payroll:create_adjustment",
    entityType: "payroll_run",
    entityId: row!.id,
    after: { yearMonth: source.yearMonth, sourceRunId: source.id },
  });

  return toRunDto(row!);
}

/** Owner marks statutory YAML rules as CA-verified (sets companies.rulesVerifiedAt). */
export async function markRulesVerified(actor: Actor): Promise<{ rulesVerifiedAt: Date }> {
  if (actor.role !== "owner") throw new PayrollAccessError("Only the owner can mark rules verified");
  const db = getDb();
  const now = new Date();
  const [updated] = await db
    .update(schema.companies)
    .set({ rulesVerifiedAt: now, updatedAt: now })
    .returning({ rulesVerifiedAt: schema.companies.rulesVerifiedAt });
  if (!updated?.rulesVerifiedAt) {
    throw new PayrollValidationError("Company not found");
  }
  await writeAudit({
    actorId: actor.id,
    action: "payroll:mark_rules_verified",
    entityType: "company",
    entityId: "singleton",
    after: { rulesVerifiedAt: updated.rulesVerifiedAt.toISOString() },
  });
  return { rulesVerifiedAt: updated.rulesVerifiedAt };
}

export async function listRuns(actor: Actor): Promise<PayrollRunDto[]> {
  await assertDraftAction(actor);
  const rows = await getDb()
    .select()
    .from(schema.payrollRuns)
    .orderBy(sql`${schema.payrollRuns.yearMonth} desc`, asc(schema.payrollRuns.createdAt));
  return rows.map(toRunDto);
}

export async function getRun(runId: string, actor: Actor): Promise<PayrollRunDto> {
  await assertDraftAction(actor);
  return getRunWithLines(runId);
}

export async function deleteDraft(runId: string, actor: Actor): Promise<void> {
  if (!can(actor.role, "payroll:delete_draft")) throw new PayrollAccessError();
  const db = getDb();
  const run = await loadRun(runId, db);
  if (run.status === "locked") throw new PayrollLockedError();
  await db.delete(schema.payrollRuns).where(eq(schema.payrollRuns.id, runId));
  await writeAudit({
    actorId: actor.id,
    action: "payroll:delete_draft",
    entityType: "payroll_run",
    entityId: runId,
    before: { yearMonth: run.yearMonth, status: run.status },
  });
}
