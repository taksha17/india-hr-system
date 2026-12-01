import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db/client";
import { EXPORT_TYPES, type ExportType } from "@/lib/payroll/exports";

export const dynamic = "force-dynamic";

const LABELS: Record<ExportType, string> = {
  payslips: "Payslips (PDF)",
  bank_csv: "Bank transfer CSV",
  pf_ecr: "PF ECR",
  esi: "ESI file",
  pt_statement: "Professional tax statement",
  form24q: "Form 24Q data",
  form16: "Form 16",
};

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

  const runs = await getDb()
    .select()
    .from(schema.payrollRuns)
    .where(eq(schema.payrollRuns.status, "locked"))
    .orderBy(asc(schema.payrollRuns.yearMonth));

  const hubTypes = EXPORT_TYPES.filter((t) => t !== "payslips");

  return (
    <section>
      <h1>Filings</h1>
      <p className="lede">
        Download bank, PF, ESI, PT, Form 24Q, and Form 16 artefacts from locked payroll runs.
      </p>

      {runs.length === 0 ? (
        <div className="empty">
          <p>
            No locked runs yet. Lock a payroll month from <Link href="/payroll">Payroll</Link> to
            generate exports.
          </p>
        </div>
      ) : (
        <div className="stack">
          {runs.map((run) => (
            <div key={run.id}>
              <h2>
                {run.yearMonth}{" "}
                <span className="muted">
                  <Link href={`/payroll/${run.id}`}>open run</Link>
                </span>
              </h2>
              <ul className="list">
                {hubTypes.map((type) =>
                  type === "form16" ? (
                    <li key={type}>
                      <a href={`/api/payroll/runs/${run.id}/exports/form16`}>
                        {LABELS.form16} (list employee codes)
                      </a>
                    </li>
                  ) : (
                    <li key={type}>
                      <a href={`/api/payroll/runs/${run.id}/exports/${type}`}>{LABELS[type]}</a>
                    </li>
                  ),
                )}
                <li>
                  <a href={`/api/payroll/runs/${run.id}/exports/payslips`}>
                    {LABELS.payslips} (list employee codes)
                  </a>
                </li>
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
