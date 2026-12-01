import Link from "next/link";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { asc, eq, inArray } from "drizzle-orm";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";
import { getDb, schema } from "@/lib/db/client";
import { financialYearLabel, monthsInFinancialYear } from "@/lib/payroll/pdfForm16";
import { fyQuarter, RUN_EXPORT_TYPES, type RunExportType } from "@/lib/payroll/exports";
import { GenerateForm16Button, RegenerateExportsButton } from "./filings-actions";

export const dynamic = "force-dynamic";

const LABELS: Record<RunExportType, string> = {
  payslips: "Payslips (PDF)",
  bank_csv: "Bank transfer CSV",
  pf_ecr: "PF ECR",
  esi: "ESI file",
  pt_statement: "Professional tax statement",
  form24q: "Form 24Q (quarter)",
};

function uploadsRoot(): string {
  return path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
}

async function listForm16Codes(fy: string): Promise<string[]> {
  try {
    const files = await readdir(path.join(uploadsRoot(), "exports", "filings", "form16", fy));
    return files.filter((f) => f.endsWith(".pdf")).map((f) => f.replace(/\.pdf$/, "")).sort();
  } catch {
    return [];
  }
}

export default async function FilingsPage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;

  if (!can(role, "payroll:filings")) {
    return (
      <section>
        <h1>Filings</h1>
        <p className="lede">You don&apos;t have access to statutory filings.</p>
      </section>
    );
  }

  const company = await getCompany();
  const fyStart = company?.financialYearStartMonth ?? 4;

  const runs = await getDb()
    .select()
    .from(schema.payrollRuns)
    .where(eq(schema.payrollRuns.status, "locked"))
    .orderBy(asc(schema.payrollRuns.yearMonth));

  const runIds = runs.map((r) => r.id);
  const lines =
    runIds.length === 0
      ? []
      : await getDb()
          .select({
            runId: schema.payrollLines.runId,
            employeeId: schema.payrollLines.employeeId,
            excluded: schema.payrollLines.excluded,
          })
          .from(schema.payrollLines)
          .where(inArray(schema.payrollLines.runId, runIds));

  const empIds = [...new Set(lines.filter((l) => !l.excluded).map((l) => l.employeeId))];
  const employees =
    empIds.length === 0
      ? []
      : await getDb()
          .select({
            id: schema.employees.id,
            employeeCode: schema.employees.employeeCode,
            firstName: schema.employees.firstName,
            lastName: schema.employees.lastName,
          })
          .from(schema.employees)
          .where(inArray(schema.employees.id, empIds));
  const empById = new Map(employees.map((e) => [e.id, e]));

  const fySet = new Set<string>();
  for (const run of runs) {
    fySet.add(financialYearLabel(run.yearMonth, fyStart));
  }
  // Also offer current FY even if empty
  const now = new Date();
  const nowYm = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  fySet.add(financialYearLabel(nowYm, fyStart));
  const fys = [...fySet].sort();

  const form16ByFy = new Map<string, string[]>();
  for (const fy of fys) {
    form16ByFy.set(fy, await listForm16Codes(fy));
  }

  const hubTypes = RUN_EXPORT_TYPES.filter((t) => t !== "payslips");

  return (
    <section>
      <h1>Filings</h1>
      <p className="lede">
        Download bank, PF, ESI, PT, and Form 24Q from locked runs. Generate Form 16 per financial
        year when requested.
      </p>

      <div className="stack">
        <h2>Form 16 (financial year)</h2>
        {fys.map((fy) => {
          const codes = form16ByFy.get(fy) ?? [];
          const months = monthsInFinancialYear(fy, fyStart);
          return (
            <div key={fy}>
              <h3>FY {fy}</h3>
              <p className="muted">
                Months {months[0]} … {months[months.length - 1]}
              </p>
              <GenerateForm16Button fy={fy} />
              {codes.length === 0 ? (
                <p className="muted">No Form 16 PDFs yet — generate after locking runs in this FY.</p>
              ) : (
                <ul className="list">
                  {codes.map((code) => (
                    <li key={code}>
                      <a href={`/api/payroll/filings/form16?fy=${encodeURIComponent(fy)}&employeeCode=${encodeURIComponent(code)}`}>
                        Form 16 — {code}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {runs.length === 0 ? (
        <div className="empty">
          <p>
            No locked runs yet. Lock a payroll month from <Link href="/payroll">Payroll</Link> to
            generate exports.
          </p>
        </div>
      ) : (
        <div className="stack">
          <h2>Locked runs</h2>
          {runs.map((run) => {
            const q = fyQuarter(run.yearMonth, fyStart);
            const runEmps = lines
              .filter((l) => l.runId === run.id && !l.excluded)
              .map((l) => empById.get(l.employeeId))
              .filter((e): e is NonNullable<typeof e> => !!e)
              .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

            return (
              <div key={run.id}>
                <h3>
                  {run.yearMonth}{" "}
                  <span className="muted">
                    ({q.fyLabel} Q{q.quarter}) · <Link href={`/payroll/${run.id}`}>open run</Link>
                  </span>
                </h3>
                <RegenerateExportsButton runId={run.id} />
                <ul className="list">
                  {hubTypes.map((type) => (
                    <li key={type}>
                      <a href={`/api/payroll/runs/${run.id}/exports/${type}`}>{LABELS[type]}</a>
                    </li>
                  ))}
                </ul>
                <h4>{LABELS.payslips}</h4>
                {runEmps.length === 0 ? (
                  <p className="muted">No included employees on this run.</p>
                ) : (
                  <ul className="list">
                    {runEmps.map((e) => (
                      <li key={e.id}>
                        <a
                          href={`/api/payroll/runs/${run.id}/exports/payslips?employeeCode=${encodeURIComponent(e.employeeCode)}`}
                        >
                          {e.employeeCode} — {e.firstName} {e.lastName}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
