import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import type { PayslipLine } from "@india-hr/payroll-engine";
import { sendMail } from "@/lib/email";
import { getDb, schema } from "@/lib/db/client";
import { readVault } from "@/lib/vault";
import { financialYearLabel, renderForm16Pdf } from "./pdfForm16";
import { renderPayslipPdf } from "./pdfPayslip";

export const EXPORT_TYPES = [
  "payslips",
  "bank_csv",
  "pf_ecr",
  "esi",
  "pt_statement",
  "form24q",
  "form16",
] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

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

function uploadsRoot(): string {
  return path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
}

export function exportDirForRun(runId: string): string {
  return path.join(uploadsRoot(), "exports", runId);
}

/** Relative path under uploads root for a given export artefact. */
export function exportRelPath(runId: string, type: ExportType, employeeCode?: string): string {
  switch (type) {
    case "payslips":
      if (!employeeCode) throw new Error("employeeCode required for payslips");
      return `exports/${runId}/payslips/${employeeCode}.pdf`;
    case "form16":
      if (!employeeCode) throw new Error("employeeCode required for form16");
      return `exports/${runId}/form16/${employeeCode}.pdf`;
    case "bank_csv":
      return `exports/${runId}/bank.csv`;
    case "pf_ecr":
      return `exports/${runId}/pf_ecr.txt`;
    case "esi":
      return `exports/${runId}/esi.csv`;
    case "pt_statement":
      return `exports/${runId}/pt_statement.csv`;
    case "form24q":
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

/**
 * Writes payslip PDFs, bank CSV, PF ECR, ESI, PT, Form 24Q, and Form 16 under
 * `uploads/exports/{runId}/`. Reads the locked snapshot only — never mutates
 * `payroll_lines.netPay`. Emails "payslip ready" after files succeed.
 */
export async function generateExports(runId: string): Promise<void> {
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
  const employees: EmpRow[] =
    empIds.length === 0
      ? []
      : await db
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
          .where(inArray(schema.employees.id, empIds));

  const empById = new Map(employees.map((e) => [e.id, e]));
  const [company] = await db.select().from(schema.companies).limit(1);
  const companyName = company?.legalName ?? "Company";
  const fyStart = company?.financialYearStartMonth ?? 4;
  const fyLabel = financialYearLabel(run.yearMonth, fyStart);
  const actorId = run.lockedBy;

  const outDir = exportDirForRun(runId);
  await mkdir(path.join(outDir, "payslips"), { recursive: true });
  await mkdir(path.join(outDir, "form16"), { recursive: true });

  // Cache vault reads per employee (bank + UAN + PAN) — one audited read each.
  const vaultCache = new Map<
    string,
    { pan: string | null; uan: string | null; bankAccount: string | null; ifsc: string | null }
  >();
  async function vaultFor(employeeId: string) {
    if (!actorId) return { pan: null, uan: null, bankAccount: null, ifsc: null };
    const hit = vaultCache.get(employeeId);
    if (hit) return hit;
    try {
      const v = await readVault(employeeId, actorId);
      const slim = {
        pan: v.pan,
        uan: v.uan,
        bankAccount: v.bankAccount,
        ifsc: v.ifsc,
      };
      vaultCache.set(employeeId, slim);
      return slim;
    } catch {
      const empty = { pan: null, uan: null, bankAccount: null, ifsc: null };
      vaultCache.set(employeeId, empty);
      return empty;
    }
  }

  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const name = `${emp.firstName} ${emp.lastName}`.trim();
    const vault = await vaultFor(line.employeeId);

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

    const form16Buf = await renderForm16Pdf({
      companyName,
      companyPan: company?.pan ?? null,
      companyTan: company?.tan ?? null,
      financialYearLabel: fyLabel,
      employeeCode: emp.employeeCode,
      employeeName: name,
      employeePan: vault.pan,
      yearMonth: run.yearMonth,
      tdsAmount: lineAmount(slipLines, "TDS"),
      netPay: String(line.netPay),
    });
    await writeBinary(path.join(outDir, "form16", `${emp.employeeCode}.pdf`), form16Buf);
  }

  const bankRows: string[] = ["beneficiary_name,account_number,ifsc,amount,narration"];
  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const name = `${emp.firstName} ${emp.lastName}`.trim();
    const vault = await vaultFor(line.employeeId);
    bankRows.push(
      csvRow([
        name,
        vault.bankAccount ?? "",
        vault.ifsc ?? "",
        String(line.netPay),
        `Salary ${run.yearMonth} ${emp.employeeCode}`,
      ]),
    );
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

  const f24Rows: string[] = ["employee_code,employee_pan,year_month,tds_amount,net_pay"];
  for (const line of included) {
    const emp = empById.get(line.employeeId);
    if (!emp) continue;
    const slipLines = (line.linesJson ?? []) as PayslipLine[];
    const vault = await vaultFor(line.employeeId);
    f24Rows.push(
      csvRow([
        emp.employeeCode,
        vault.pan ?? "",
        run.yearMonth,
        lineAmount(slipLines, "TDS").toFixed(2),
        String(line.netPay),
      ]),
    );
  }
  await writeText(path.join(outDir, "form24q.csv"), f24Rows.join("\n") + "\n");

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
}
