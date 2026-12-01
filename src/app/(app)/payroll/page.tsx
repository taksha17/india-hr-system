import Link from "next/link";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";
import { listEmployees } from "@/lib/employees/service";
import { listRuns } from "@/lib/payroll/runService";
import {
  CreateDraftForm,
  CreateFullAndFinalForm,
  MarkRulesVerifiedButton,
} from "./payroll-actions";

export const dynamic = "force-dynamic";

function kindLabel(kind: string): string {
  if (kind === "full_and_final") return "full & final";
  if (kind === "adjustment") return "adjustment";
  return "monthly";
}

export default async function PayrollPage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  const actor = { id: user.id, role };

  if (!can(role, "payroll:draft")) {
    return (
      <section>
        <h1>Payroll</h1>
        <p className="lede">You don&apos;t have access to payroll.</p>
      </section>
    );
  }

  const company = await getCompany();
  const runs = await listRuns(actor);
  const employees = can(role, "employees:manage")
    ? await listEmployees(actor)
    : [];
  const ffEmployees = employees.map((e) => ({
    id: e.id,
    label: `${e.employeeCode} — ${e.firstName} ${e.lastName}${e.exitDate ? ` (exit ${e.exitDate})` : ""}`,
  }));
  const verified = !!company?.rulesVerifiedAt;

  return (
    <section>
      <h1>Payroll</h1>
      <p className="lede">Draft, review exceptions, and lock monthly runs.</p>

      {!verified && (
        <div className="banner warn" role="status">
          <p>
            Statutory rule files are not CA-verified. You can draft and calculate, but{" "}
            <strong>lock is blocked</strong> until an owner marks rules verified.
          </p>
          {role === "owner" && <MarkRulesVerifiedButton />}
        </div>
      )}

      {verified && company?.rulesVerifiedAt && (
        <p className="muted">
          Rules verified {company.rulesVerifiedAt.toISOString().slice(0, 10)}.
        </p>
      )}

      <div className="stack">
        <h2>New draft</h2>
        <CreateDraftForm />
      </div>

      <div className="stack">
        <h2>Full &amp; final</h2>
        <p className="muted">
          Exit settlement for one employee. Can coexist with the monthly draft for the same month.
        </p>
        <CreateFullAndFinalForm employees={ffEmployees} />
      </div>

      <h2>Runs</h2>
      {runs.length === 0 ? (
        <div className="empty">
          <p>No payroll runs yet. Freeze attendance for a month, then create a draft.</p>
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Month</th>
              <th>Kind</th>
              <th>Status</th>
              <th>Adjustment</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td>{r.yearMonth}</td>
                <td>{kindLabel(r.kind)}</td>
                <td>{r.status}</td>
                <td>{r.sourceRunId ? "yes" : "—"}</td>
                <td>
                  <Link href={`/payroll/${r.id}`}>Open</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
