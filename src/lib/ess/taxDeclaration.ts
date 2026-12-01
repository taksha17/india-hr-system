import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { TaxDeclaration } from "@india-hr/payroll-engine";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema } from "@/lib/db/client";
import { financialYearLabel } from "@/lib/payroll/pdfForm16";
import { resolveOwnEmployee } from "./ownEmployee";

export type Actor = { id: string; role: Role };

export class EssValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "EssValidationError";
  }
}
export class EssAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "EssAccessError";
  }
}
export class EssNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "EssNotFoundError";
  }
}

const FY_LABEL = /^\d{4}-\d{2}$/;

const inputSchema = z
  .object({
    regime: z.enum(["old", "new"]),
    exemptions: z.number().finite().min(0).optional(),
  })
  .strict();

export type TaxDeclarationInput = z.input<typeof inputSchema>;

export type TaxDeclarationDto = {
  id: string;
  employeeId: string;
  financialYear: string;
  regime: "old" | "new";
  exemptions: number;
  createdAt: Date;
  updatedAt: Date;
};

function money(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function toDto(row: {
  id: string;
  employeeId: string;
  financialYear: string;
  regime: "old" | "new";
  exemptions: string;
  createdAt: Date;
  updatedAt: Date;
}): TaxDeclarationDto {
  return {
    id: row.id,
    employeeId: row.employeeId,
    financialYear: row.financialYear,
    regime: row.regime,
    exemptions: Number(row.exemptions),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Map a stored declaration to the payroll-engine `TaxDeclaration` input shape. */
export function toEngineTaxDeclaration(
  row: TaxDeclarationDto | null | undefined,
): TaxDeclaration | undefined {
  if (!row) return undefined;
  return {
    regime: row.regime,
    exemptions: row.exemptions,
  };
}

async function companyFyStart(): Promise<number> {
  const [company] = await getDb()
    .select({ financialYearStartMonth: schema.companies.financialYearStartMonth })
    .from(schema.companies)
    .limit(1);
  return company?.financialYearStartMonth ?? 4;
}

/** Current FY label (e.g. `2026-27`) for “now” and company FY start month. */
export function currentFinancialYear(now = new Date(), fyStartMonth = 4): string {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const yearMonth = `${y}-${String(m).padStart(2, "0")}`;
  return financialYearLabel(yearMonth, fyStartMonth);
}

export async function getTaxDeclaration(
  financialYear: string,
  actor: Actor,
): Promise<TaxDeclarationDto | null> {
  if (!can(actor.role, "tax:declare_own")) throw new EssAccessError();
  if (!FY_LABEL.test(financialYear)) {
    throw new EssValidationError("financialYear must look like YYYY-YY (e.g. 2026-27)");
  }
  const me = await resolveOwnEmployee(actor.id);
  if (!me) throw new EssValidationError("Your account is not linked to an employee record");

  const [row] = await getDb()
    .select()
    .from(schema.taxDeclarations)
    .where(
      and(
        eq(schema.taxDeclarations.employeeId, me.id),
        eq(schema.taxDeclarations.financialYear, financialYear),
      ),
    )
    .limit(1);
  return row ? toDto(row as Parameters<typeof toDto>[0]) : null;
}

/**
 * Create or update the signed-in employee’s tax declaration for a FY.
 * Defaults to the current FY when `financialYear` is omitted.
 */
export async function upsertTaxDeclaration(
  input: TaxDeclarationInput,
  actor: Actor,
  opts?: { financialYear?: string },
): Promise<TaxDeclarationDto> {
  if (!can(actor.role, "tax:declare_own")) throw new EssAccessError();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    throw new EssValidationError(parsed.error.issues[0]?.message ?? "Invalid tax declaration");
  }

  const me = await resolveOwnEmployee(actor.id);
  if (!me) throw new EssValidationError("Your account is not linked to an employee record");

  const fyStart = await companyFyStart();
  const financialYear = opts?.financialYear ?? currentFinancialYear(new Date(), fyStart);
  if (!FY_LABEL.test(financialYear)) {
    throw new EssValidationError("financialYear must look like YYYY-YY (e.g. 2026-27)");
  }

  const exemptions = money(parsed.data.exemptions ?? 0);
  const db = getDb();

  const [existing] = await db
    .select()
    .from(schema.taxDeclarations)
    .where(
      and(
        eq(schema.taxDeclarations.employeeId, me.id),
        eq(schema.taxDeclarations.financialYear, financialYear),
      ),
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(schema.taxDeclarations)
      .set({
        regime: parsed.data.regime,
        exemptions,
        updatedAt: new Date(),
      })
      .where(eq(schema.taxDeclarations.id, existing.id))
      .returning();
    return toDto(updated as Parameters<typeof toDto>[0]);
  }

  const [inserted] = await db
    .insert(schema.taxDeclarations)
    .values({
      employeeId: me.id,
      financialYear,
      regime: parsed.data.regime,
      exemptions,
    })
    .returning();
  return toDto(inserted as Parameters<typeof toDto>[0]);
}

/**
 * Load engine-shaped tax declaration for payroll calculate (no actor — internal).
 * Returns undefined when the employee has not declared for that FY.
 */
export async function getTaxDeclarationForPayroll(
  employeeId: string,
  yearMonth: string,
): Promise<TaxDeclaration | undefined> {
  const fyStart = await companyFyStart();
  const financialYear = financialYearLabel(yearMonth, fyStart);
  const [row] = await getDb()
    .select()
    .from(schema.taxDeclarations)
    .where(
      and(
        eq(schema.taxDeclarations.employeeId, employeeId),
        eq(schema.taxDeclarations.financialYear, financialYear),
      ),
    )
    .limit(1);
  if (!row) return undefined;
  return toEngineTaxDeclaration(toDto(row as Parameters<typeof toDto>[0]));
}
