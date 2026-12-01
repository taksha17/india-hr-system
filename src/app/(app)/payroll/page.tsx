import Link from "next/link";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";
import { listRuns } from "@/lib/payroll/runService";
import { CreateDraftForm, MarkRulesVerifiedButton } from "./payroll-actions";

export const dynamic = "force-dynamic";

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
              <th>Status</th>
              <th>Adjustment</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td>{r.yearMonth}</td>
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
