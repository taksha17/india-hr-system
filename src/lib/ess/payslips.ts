import { and, asc, eq } from "drizzle-orm";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema } from "@/lib/db/client";
import { exportRelPath } from "@/lib/payroll/exports";
import { readUpload } from "@/lib/uploads";
import { EssAccessError, EssNotFoundError, EssValidationError } from "./taxDeclaration";
import { resolveOwnEmployee } from "./ownEmployee";

export type Actor = { id: string; role: Role };

export { EssAccessError, EssNotFoundError, EssValidationError };

export type OwnPayslipListItem = {
  runId: string;
  yearMonth: string;
  employeeCode: string;
  netPay: string;
  lockedAt: Date | null;
};

/** Locked-run payslips for the signed-in employee (from export artefacts). */
export async function listOwnPayslips(actor: Actor): Promise<OwnPayslipListItem[]> {
  if (!can(actor.role, "payslip:read_own")) throw new EssAccessError();
  const me = await resolveOwnEmployee(actor.id);
  if (!me) return [];

  const rows = await getDb()
    .select({
      runId: schema.payrollRuns.id,
      yearMonth: schema.payrollRuns.yearMonth,
      lockedAt: schema.payrollRuns.lockedAt,
      netPay: schema.payrollLines.netPay,
      excluded: schema.payrollLines.excluded,
    })
    .from(schema.payrollLines)
    .innerJoin(schema.payrollRuns, eq(schema.payrollRuns.id, schema.payrollLines.runId))
    .where(
      and(
        eq(schema.payrollLines.employeeId, me.id),
        eq(schema.payrollRuns.status, "locked"),
        eq(schema.payrollLines.excluded, false),
      ),
    )
    .orderBy(asc(schema.payrollRuns.yearMonth));

  return rows.map((r) => ({
    runId: r.runId,
    yearMonth: r.yearMonth,
    employeeCode: me.employeeCode,
    netPay: String(r.netPay),
    lockedAt: r.lockedAt,
  }));
}

/**
 * Read the payslip PDF for the signed-in employee’s own code only.
 * Passing another employee’s code yields 403 — never reads their file.
 */
export async function readOwnPayslipPdf(
  runId: string,
  actor: Actor,
  opts?: { employeeCode?: string },
): Promise<Buffer> {
  if (!can(actor.role, "payslip:read_own")) throw new EssAccessError();
  const me = await resolveOwnEmployee(actor.id);
  if (!me) throw new EssValidationError("Your account is not linked to an employee record");

  if (opts?.employeeCode && opts.employeeCode !== me.employeeCode) {
    throw new EssAccessError("Cannot read another employee’s payslip");
  }

  const [run] = await getDb()
    .select()
    .from(schema.payrollRuns)
    .where(eq(schema.payrollRuns.id, runId))
    .limit(1);
  if (!run || run.status !== "locked") {
    throw new EssNotFoundError("Payslip not found");
  }

  const [line] = await getDb()
    .select({
      employeeId: schema.payrollLines.employeeId,
      excluded: schema.payrollLines.excluded,
    })
    .from(schema.payrollLines)
    .where(
      and(eq(schema.payrollLines.runId, runId), eq(schema.payrollLines.employeeId, me.id)),
    )
    .limit(1);
  if (!line || line.excluded) {
    throw new EssNotFoundError("Payslip not found");
  }

  const rel = exportRelPath(runId, "payslips", me.employeeCode);
  try {
    return await readUpload(rel);
  } catch {
    throw new EssNotFoundError(`Payslip PDF not found for ${me.employeeCode}`);
  }
}
