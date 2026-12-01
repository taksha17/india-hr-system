import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import type { PayslipLine } from "@india-hr/payroll-engine";
import { writeAudit } from "@/lib/audit";
import { sendMail } from "@/lib/email";
import { getDb, schema } from "@/lib/db/client";
import { readVault } from "@/lib/vault";
import {
  financialYearLabel,
  monthsInFinancialYear,
  renderForm16Pdf,
} from "./pdfForm16";
import { renderPayslipPdf } from "./pdfPayslip";

/** Per-run downloadable artefacts (Form 16 is FY-scoped, not per-run). */
export const RUN_EXPORT_TYPES = [
  "payslips",
  "bank_csv",
  "pf_ecr",
  "esi",
  "pt_statement",
  "form24q",
] as const;
export type RunExportType = (typeof RUN_EXPORT_TYPES)[number];

/** @deprecated Prefer RUN_EXPORT_TYPES; kept for filings labels compatibility. */
export const EXPORT_TYPES = [...RUN_EXPORT_TYPES, "form16"] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

export type GenerateExportsOptions = {
  /**
   * Reserved for callers; email is driven solely by the `.payslip-notified`
   * marker (see `generateExports`). Kept for lock/regen API compatibility.
   */
  notify?: boolean;
  /** Actor for audit + vault reads; falls back to `run.lockedBy`. */
  actorId?: string;
};

export class ExportDraftError extends Error {
  readonly status = 409;
  constructor(message = "Exports can only be generated for a locked payroll run") {
    super(message);
    this.name = "ExportDraftError";
  }
}

export class ExportNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Export not found") {
    super(message);
    this.name = "ExportNotFoundError";
  }
}

export class ExportBankDetailsError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ExportBankDetailsError";
  }
}

export class ExportValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ExportValidationError";
  }
}

function uploadsRoot(): string {
  return path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
}

export function exportDirForRun(runId: string): string {
  return path.join(uploadsRoot(), "exports", runId);
}

const NOTIFIED_MARKER = ".payslip-notified";

/** FY quarter for a calendar yearMonth (default FY start = April). */
export function fyQuarter(
  yearMonth: string,
  fyStartMonth = 4,
): { fyLabel: string; quarter: number; months: string[] } {
  const [ys, ms] = yearMonth.split("-").map(Number);
  const fyStartYear = ms >= fyStartMonth ? ys! : ys! - 1;
  const idx = (ms! - fyStartMonth + 12) % 12;
  const q = Math.floor(idx / 3); // 0–3
  const months: string[] = [];
  for (let i = 0; i < 3; i++) {
    const abs = q * 3 + i;
    const calMonth = ((fyStartMonth - 1 + abs) % 12) + 1;
    const calYear = fyStartYear + Math.floor((fyStartMonth - 1 + abs) / 12);
    months.push(`${calYear}-${String(calMonth).padStart(2, "0")}`);
  }
  return {
    fyLabel: `${fyStartYear}-${String(fyStartYear + 1).slice(2)}`,
    quarter: q + 1,
    months,
  };
}

export function filingsForm24qRel(fyLabel: string, quarter: number): string {
  return `exports/filings/form24q/${fyLabel}-Q${quarter}.csv`;
}

export function filingsForm16Rel(fyLabel: string, employeeCode: string): string {
  return `exports/filings/form16/${fyLabel}/${employeeCode}.pdf`;
}

/** Relative path under uploads root for a per-run export artefact. */
export function exportRelPath(runId: string, type: RunExportType, employeeCode?: string): string {
  switch (type) {
    case "payslips":
      if (!employeeCode) throw new Error("employeeCode required for payslips");
      return `exports/${runId}/payslips/${employeeCode}.pdf`;
    case "bank_csv":
      return `exports/${runId}/bank.csv`;
    case "pf_ecr":
      return `exports/${runId}/pf_ecr.txt`;
    case "esi":
      return `exports/${runId}/esi.csv`;
    case "pt_statement":
      return `exports/${runId}/pt_statement.csv`;
    case "form24q":
      // Resolved via run yearMonth at download time; placeholder path unused.
      return `exports/${runId}/form24q.csv`;
  }
}

function lineAmount(lines: PayslipLine[], code: string): number {
  return lines.filter((l) => l.code === code).reduce((s, l) => s + Number(l.amount), 0);
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function csvRow(cols: (string | number)[]): string {
  return cols.map((c) => csvEscape(String(c))).join(",");
}

async function writeText(abs: string, body: string): Promise<void> {
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, body, { encoding: "utf8", mode: 0o640 });
}

async function writeBinary(abs: string, body: Buffer): Promise<void> {
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, body, { mode: 0o640 });
}

type EmpRow = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  workEmail: string | null;
  workState: string;
  designation: string | null;
};

type VaultSlim = {
  pan: string | null;
  uan: string | null;
  bankAccount: string | null;
  ifsc: string | null;
};

async function loadEmployees(ids: string[]): Promise<EmpRow[]> {
  if (ids.length === 0) return [];
  const db = getDb();
  return db
    .select({
      id: schema.employees.id,
      employeeCode: schema.employees.employeeCode,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      workEmail: schema.employees.workEmail,
      workState: schema.employees.workState,
      designation: schema.employees.designation,
    })
    .from(schema.employees)
    .where(inArray(schema.employees.id, ids));
}

/**
 * Writes payslip PDFs, bank CSV, PF ECR, ESI, PT under `uploads/exports/{runId}/`,
 * and replaces the FY-quarter Form 24Q aggregate under `uploads/exports/filings/form24q/`.
 * Does not write Form 16 (use `generateForm16ForFy`). Never mutates `netPay`.
 *
 * Payslip-ready email rule: on every successful export, if
 * `uploads/exports/{runId}/.payslip-notified` is absent, send mail and write
 * the marker; if the marker already exists, skip email. Lock and regenerate
 * share this rule so a failed first export (e.g. missing bank) still emails
 * on the first successful recovery regen.
 */
export async function generateExports(
  runId: string,
  _opts: GenerateExportsOptions = {},
): Promise<void> {
  const db = getDb();

  const [run] = await db
    .select()
    .from(schema.payrollRuns)
    .where(eq(schema.payrollRuns.id, runId))
    .limit(1);
  if (!run) throw new ExportNotFoundError("Payroll run not found");
  if (run.status !== "locked") {
    throw new ExportDraftError(`Cannot export draft run ${runId}; lock the run first`);
  }

  const lines = await db
    .select()
    .from(schema.payrollLines)
    .where(eq(schema.payrollLines.runId, runId));

  const included = lines.filter((l) => !l.excluded);
  const empIds = [...new Set(lines.map((l) => l.employeeId))];
  const employees = await loadEmployees(empIds);
  const empById = new Map(employees.map((e) => [e.id, e]));

  const [company] = await db.select().from(schema.companies).limit(1);
  const companyName = company?.legalName ?? "Company";
  const fyStart = company?.financialYearStartMonth ?? 4;
  const actorId = _opts.actorId ?? run.lockedBy ?? run.createdBy;

  const outDir = exportDirForRun(runId);
  await mkdir(path.join(outDir, "payslips"), { recursive: true });

  const vaultCache = new Map<string, VaultSlim>();
  async function vaultFor(employeeId: string): Promise<VaultSlim> {
    if (!actorId) return { pan: null, uan: null, bankAccount: null, ifsc: null };
    const hit = vaultCache.get(employeeId);
    if (hit) return hit;
    try {
      const v = await readVault(employeeId, actorId);
      const slim: VaultSlim = {
        pan: v.pan,
        uan: v.uan,
        bankAccount: v.bankAccount,
        ifsc: v.ifsc,
      };
      vaultCache.set(employeeId, slim);
      return slim;
    } catch {
      const empty: VaultSlim = { pan: null, uan: null, bankAccount: null, ifsc: null };
      vaultCache.set(employeeId, empty);
      return empty;
    }
  }

  // --- Bank CSV first (hard-fail before writing other artefacts if details missing) ---
  const bankMissing: string[] = [];
  const bankRows: string[] = ["beneficiary_name,account_number,ifsc,amount,narration"];
  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const name = `${emp.firstName} ${emp.lastName}`.trim();
    const vault = await vaultFor(line.employeeId);
    const account = vault.bankAccount?.trim() ?? "";
    const ifsc = vault.ifsc?.trim() ?? "";
    if (!account || !ifsc) {
      bankMissing.push(`${emp.employeeCode} (${name})`);
      continue;
    }
    bankRows.push(
      csvRow([
        name,
        account,
        ifsc,
        String(line.netPay),
        `Salary ${run.yearMonth} ${emp.employeeCode}`,
      ]),
    );
  }
  if (bankMissing.length > 0) {
    throw new ExportBankDetailsError(
      `Cannot build bank.csv: missing account/IFSC for: ${bankMissing.join("; ")}`,
    );
  }

  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const name = `${emp.firstName} ${emp.lastName}`.trim();

    const payslipBuf = await renderPayslipPdf({
      companyName,
      yearMonth: run.yearMonth,
      employeeCode: emp.employeeCode,
      employeeName: name,
      designation: emp.designation,
      workState: emp.workState,
      payableDays: String(line.payableDays),
      netPay: String(line.netPay),
      lines: slipLines,
    });
    await writeBinary(path.join(outDir, "payslips", `${emp.employeeCode}.pdf`), payslipBuf);
  }

  await writeText(path.join(outDir, "bank.csv"), bankRows.join("\n") + "\n");

  const pfRows: string[] = [
    `# PF ECR ${company?.pfRegistration ?? ""} ${run.yearMonth}`,
    "# UAN^MEMBER_NAME^GROSS^EPF_WAGES^EE_SHARE^ER_SHARE^NCP_DAYS^EMPLOYEE_CODE",
  ];
  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const vault = await vaultFor(line.employeeId);
    const earnings = slipLines
      .filter((l) => l.kind === "earning")
      .reduce((s, l) => s + Number(l.amount), 0);
    const name = `${emp.firstName} ${emp.lastName}`.trim();
    pfRows.push(
      [
        vault.uan ?? "",
        name,
        earnings.toFixed(2),
        earnings.toFixed(2),
        lineAmount(slipLines, "PF_EE").toFixed(2),
        lineAmount(slipLines, "PF_ER").toFixed(2),
        "0",
        emp.employeeCode,
      ].join("^"),
    );
  }
  await writeText(path.join(outDir, "pf_ecr.txt"), pfRows.join("\n") + "\n");

  const esiRows: string[] = [
    "employee_code,name,payable_days,gross_wages,ee_contribution,er_contribution",
  ];
  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const earnings = slipLines
      .filter((l) => l.kind === "earning")
      .reduce((s, l) => s + Number(l.amount), 0);
    esiRows.push(
      csvRow([
        emp.employeeCode,
        `${emp.firstName} ${emp.lastName}`.trim(),
        String(line.payableDays),
        earnings.toFixed(2),
        lineAmount(slipLines, "ESI_EE").toFixed(2),
        lineAmount(slipLines, "ESI_ER").toFixed(2),
      ]),
    );
  }
  await writeText(path.join(outDir, "esi.csv"), esiRows.join("\n") + "\n");

  const ptRows: string[] = ["employee_code,name,work_state,gross_wages,pt_amount"];
  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const earnings = slipLines
      .filter((l) => l.kind === "earning")
      .reduce((s, l) => s + Number(l.amount), 0);
    ptRows.push(
      csvRow([
        emp.employeeCode,
        `${emp.firstName} ${emp.lastName}`.trim(),
        emp.workState,
        earnings.toFixed(2),
        lineAmount(slipLines, "PT").toFixed(2),
      ]),
    );
  }
  await writeText(path.join(outDir, "pt_statement.csv"), ptRows.join("\n") + "\n");

  // --- Form 24Q: replace quarterly aggregate for this run's FY quarter ---
  const { fyLabel, quarter, months } = fyQuarter(run.yearMonth, fyStart);
  const quarterRuns = await db
    .select()
    .from(schema.payrollRuns)
    .where(
      and(eq(schema.payrollRuns.status, "locked"), inArray(schema.payrollRuns.yearMonth, months)),
    );

  const quarterRunIds = quarterRuns.map((r) => r.id);
  const runMonthById = new Map(quarterRuns.map((r) => [r.id, r.yearMonth]));
  const quarterLines =
    quarterRunIds.length === 0
      ? []
      : await db
          .select()
          .from(schema.payrollLines)
          .where(inArray(schema.payrollLines.runId, quarterRunIds));

  const qEmpIds = [...new Set(quarterLines.map((l) => l.employeeId))];
  const qEmployees = await loadEmployees(qEmpIds);
  const qEmpById = new Map(qEmployees.map((e) => [e.id, e]));

  const f24Rows: string[] = ["employee_code,employee_pan,year_month,tds_amount,net_pay"];
  const includedQuarter = quarterLines.filter((l) => !l.excluded);
  // Stable order: yearMonth then employee code
  includedQuarter.sort((a, b) => {
    const ym = (runMonthById.get(a.runId) ?? "").localeCompare(runMonthById.get(b.runId) ?? "");
    if (ym !== 0) return ym;
    const ea = qEmpById.get(a.employeeId)?.employeeCode ?? a.employeeId;
    const eb = qEmpById.get(b.employeeId)?.employeeCode ?? b.employeeId;
    return ea.localeCompare(eb);
  });

  for (const line of includedQuarter) {
    const emp = qEmpById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const vault = await vaultFor(line.employeeId);
    f24Rows.push(
      csvRow([
        emp.employeeCode,
        vault.pan ?? "",
        runMonthById.get(line.runId) ?? "",
        lineAmount(slipLines, "TDS").toFixed(2),
        String(line.netPay),
      ]),
    );
  }
  const f24Abs = path.join(uploadsRoot(), filingsForm24qRel(fyLabel, quarter));
  await writeText(f24Abs, f24Rows.join("\n") + "\n");

  // --- Email: first successful export only (marker absent → send + write) ---
  const marker = path.join(outDir, NOTIFIED_MARKER);
  let alreadyNotified = false;
  try {
    await access(marker);
    alreadyNotified = true;
  } catch {
    alreadyNotified = false;
  }
  if (!alreadyNotified) {
    for (const line of included) {
      const emp = empById.get(line.employeeId);
      if (!emp?.workEmail) continue;
      await sendMail({
        to: emp.workEmail,
        subject: `Payslip ready — ${run.yearMonth}`,
        text: [
          `Dear ${emp.firstName} ${emp.lastName},`,
          "",
          `Your payslip for ${run.yearMonth} is ready.`,
          "Sign in to the HR portal to download it.",
          "",
          "Regards,",
          "HR",
        ].join("\n"),
      });
    }
    await writeText(marker, new Date().toISOString() + "\n");
  }

  if (actorId) {
    await writeAudit({
      actorId,
      action: "payroll:export",
      entityType: "payroll_run",
      entityId: runId,
      after: {
        yearMonth: run.yearMonth,
        types: [...RUN_EXPORT_TYPES],
        includedCount: included.length,
      },
    });
  }
}

/**
 * Generate Form 16 PDFs for a financial year from all locked runs in that FY.
 * Writes under `uploads/exports/filings/form16/{fyLabel}/{employeeCode}.pdf`.
 */
export async function generateForm16ForFy(fyLabel: string, actorId: string): Promise<{
  fyLabel: string;
  employeeCodes: string[];
}> {
  if (!/^\d{4}-\d{2}$/.test(fyLabel)) {
    throw new ExportValidationError("fy must look like 2026-27");
  }
  const db = getDb();
  const [company] = await db.select().from(schema.companies).limit(1);
  const fyStart = company?.financialYearStartMonth ?? 4;
  const months = monthsInFinancialYear(fyLabel, fyStart);
  const expected = financialYearLabel(months[0]!, fyStart);
  if (expected !== fyLabel) {
    throw new ExportValidationError(`fy ${fyLabel} does not match company FY start month ${fyStart}`);
  }

  const runs = await db
    .select()
    .from(schema.payrollRuns)
    .where(
      and(eq(schema.payrollRuns.status, "locked"), inArray(schema.payrollRuns.yearMonth, months)),
    );
  if (runs.length === 0) {
    throw new ExportNotFoundError(`No locked payroll runs in FY ${fyLabel}`);
  }

  const runIds = runs.map((r) => r.id);
  const runMonthById = new Map(runs.map((r) => [r.id, r.yearMonth]));
  const lines = await db
    .select()
    .from(schema.payrollLines)
    .where(inArray(schema.payrollLines.runId, runIds));
  const included = lines.filter((l) => !l.excluded);
  const empIds = [...new Set(included.map((l) => l.employeeId))];
  const employees = await loadEmployees(empIds);
  const empById = new Map(employees.map((e) => [e.id, e]));

  type Agg = {
    tds: number;
    net: number;
    months: Set<string>;
    pan: string | null;
  };
  const byEmp = new Map<string, Agg>();

  for (const line of included) {
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const ym = runMonthById.get(line.runId) ?? "";
    let agg = byEmp.get(line.employeeId);
    if (!agg) {
      agg = { tds: 0, net: 0, months: new Set(), pan: null };
      byEmp.set(line.employeeId, agg);
    }
    agg.tds += lineAmount(slipLines, "TDS");
    agg.net += Number(line.netPay);
    if (ym) agg.months.add(ym);
  }

  // One vault read per employee for PAN
  for (const empId of byEmp.keys()) {
    try {
      const v = await readVault(empId, actorId);
      byEmp.get(empId)!.pan = v.pan;
    } catch {
      /* leave pan null */
    }
  }

  const companyName = company?.legalName ?? "Company";
  const codes: string[] = [];
  for (const [empId, agg] of byEmp) {
    const emp = empById.get(empId);
    if (!emp) continue;
    const monthsCovered = [...agg.months].sort();
    const buf = await renderForm16Pdf({
      companyName,
      companyPan: company?.pan ?? null,
      companyTan: company?.tan ?? null,
      financialYearLabel: fyLabel,
      employeeCode: emp.employeeCode,
      employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
      employeePan: agg.pan,
      monthsCovered,
      tdsAmount: agg.tds,
      netPayTotal: agg.net,
    });
    const abs = path.join(uploadsRoot(), filingsForm16Rel(fyLabel, emp.employeeCode));
    await writeBinary(abs, buf);
    codes.push(emp.employeeCode);
  }

  codes.sort();

  await writeAudit({
    actorId,
    action: "payroll:export_form16",
    entityType: "filing",
    entityId: fyLabel,
    after: { fyLabel, employeeCodes: codes },
  });

  return { fyLabel, employeeCodes: codes };
}
