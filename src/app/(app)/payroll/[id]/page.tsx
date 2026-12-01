import Link from "next/link";
import { notFound } from "next/navigation";
import { inArray } from "drizzle-orm";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";
import { getDb, schema } from "@/lib/db/client";
import { getRun, PayrollNotFoundError } from "@/lib/payroll/runService";
import { RunActions } from "../payroll-actions";

export const dynamic = "force-dynamic";

export default async function PayrollRunPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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

  const { id } = await params;
  let run;
  try {
    run = await getRun(id, actor);
  } catch (err) {
    if (err instanceof PayrollNotFoundError) notFound();
    throw err;
  }

  const company = await getCompany();
  const verified = !!company?.rulesVerifiedAt;
  const lines = run.lines ?? [];
  const empIds = [
    ...new Set([
      ...lines.map((l) => l.employeeId),
      ...(run.targetEmployeeId ? [run.targetEmployeeId] : []),
    ]),
  ];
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
  const empLabel = new Map(
    employees.map((e) => [e.id, `${e.employeeCode} — ${e.firstName} ${e.lastName}`]),
  );

  const exceptions = lines.filter((l) => (l.blockers?.length ?? 0) > 0 || l.excluded);

  return (
    <section>
      <p>
        <Link href="/payroll">← Payroll</Link>
      </p>
      <h1>
        Payroll {run.yearMonth}{" "}
        <span className="muted">
          ({run.status}
          {run.kind === "full_and_final"
            ? " · full & final"
            : run.kind === "adjustment"
              ? " · adjustment"
              : ""}
          )
        </span>
      </h1>
      {run.kind === "full_and_final" && run.targetEmployeeId && (
        <p className="muted">
          Full &amp; final for{" "}
          <Link href={`/employees/${run.targetEmployeeId}`}>
            {empLabel.get(run.targetEmployeeId) ?? run.targetEmployeeId.slice(0, 8)}
          </Link>
          {run.ffInputs &&
            (run.ffInputs.noticePay != null || run.ffInputs.leaveEncashment != null) && (
              <>
                {" "}
                — notice ₹{run.ffInputs.noticePay ?? 0}, leave encashment ₹
                {run.ffInputs.leaveEncashment ?? 0}
              </>
            )}
        </p>
      )}
      {run.sourceRunId && (
        <p className="muted">
          Adjustment of <Link href={`/payroll/${run.sourceRunId}`}>{run.sourceRunId.slice(0, 8)}…</Link>
        </p>
      )}

      {!verified && (
        <div className="banner warn" role="status">
          <p>
            Statutory rules are unverified — <strong>lock is blocked</strong> until the owner marks
            them CA-verified.
          </p>
        </div>
      )}

      <div className="stack">
        <h2>Actions</h2>
        <RunActions
          runId={run.id}
          status={run.status}
          canLock={can(role, "payroll:lock")}
          canFilings={can(role, "payroll:filings")}
        />
      </div>

      <h2>Exceptions</h2>
      {exceptions.length === 0 ? (
        <p className="muted">No blockers or exclusions on this run.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Blockers</th>
              <th>Excluded</th>
            </tr>
          </thead>
          <tbody>
            {exceptions.map((l) => (
              <tr key={l.id}>
                <td>{empLabel.get(l.employeeId) ?? l.employeeId}</td>
                <td>{(l.blockers ?? []).join("; ") || "—"}</td>
                <td>{l.excluded ? l.exclusionReason ?? "yes" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Lines</h2>
      {lines.length === 0 ? (
        <p className="muted">No lines yet — run Calculate after attendance is frozen.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Payable days</th>
              <th>Net pay</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>{empLabel.get(l.employeeId) ?? l.employeeId}</td>
                <td>{l.payableDays}</td>
                <td>{l.netPay}</td>
                <td>{l.excluded ? `excluded: ${l.exclusionReason}` : "included"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
