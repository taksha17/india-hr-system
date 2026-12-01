import { eq } from "drizzle-orm";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db/client";
import { listEmployees } from "@/lib/employees/service";
import { listPendingForActor, listPolicies, listRequestsForEmployee } from "@/lib/leave/service";
import { DecideButtons, GrantBalanceForm, PolicyForm, RequestLeaveForm } from "./leave-actions";

export const dynamic = "force-dynamic";

export default async function LeavePage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  const actor = { id: user.id, role };

  const managePolicies = can(role, "leave:manage_policies");
  const canApprove = can(role, "leave:approve");
  const canRequest = can(role, "leave:request_own");

  if (!canRequest && !canApprove && !managePolicies) {
    return (
      <section>
        <h1>Leave</h1>
        <p className="lede">You don&apos;t have access to leave.</p>
      </section>
    );
  }

  const policies = await listPolicies(actor, { activeOnly: !managePolicies });
  const [ownEmp] = await getDb()
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.userId, user.id))
    .limit(1);

  const ownRequests = ownEmp ? await listRequestsForEmployee(ownEmp.id, actor) : [];
  const pending = canApprove ? await listPendingForActor(actor) : [];

  const employeeOptions =
    managePolicies
      ? (await listEmployees(actor)).map((e) => ({
          id: e.id,
          label: `${e.employeeCode} — ${e.firstName} ${e.lastName}`,
        }))
      : [];

  return (
    <section>
      <h1>Leave</h1>
      <p className="lede">Request time off, review balances, and decide team requests.</p>

      {canApprove && (
        <div className="stack">
          <h2>Pending approvals</h2>
          {pending.length === 0 ? (
            <div className="empty">
              <h3>Inbox clear</h3>
              <p>No pending leave requests for your team.</p>
            </div>
          ) : (
            <ul className="list">
              {pending.map((r) => (
                <li key={r.id}>
                  <strong>
                    {r.employeeName ?? r.employeeId}
                    {r.policyCode ? ` · ${r.policyCode}` : ""}
                  </strong>
                  <div>
                    {r.fromDate} → {r.toDate} ({r.days} day{r.days === "1" ? "" : "s"})
                  </div>
                  <div className="muted">{r.reason}</div>
                  <DecideButtons requestId={r.id} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canRequest && (
        <div className="stack">
          <h2>Request leave</h2>
          <RequestLeaveForm
            policies={policies.map((p) => ({ id: p.id, code: p.code, name: p.name }))}
            employeeId={ownEmp?.id}
            canPickEmployee={managePolicies && !ownEmp}
            employees={employeeOptions}
          />
        </div>
      )}

      {ownEmp && ownRequests.length > 0 && (
        <div className="stack">
          <h2>Your requests</h2>
          <ul className="list">
            {ownRequests.map((r) => (
              <li key={r.id}>
                <strong>
                  {r.policyCode ?? "Leave"} · {r.status}
                </strong>
                <div>
                  {r.fromDate} → {r.toDate} ({r.days} day{r.days === "1" ? "" : "s"})
                </div>
                <div className="muted">{r.reason}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {managePolicies && (
        <>
          <div className="stack">
            <h2>Policies</h2>
            {policies.length === 0 ? (
              <p className="muted">No policies yet.</p>
            ) : (
              <ul className="list">
                {policies.map((p) => (
                  <li key={p.id}>
                    <strong>
                      {p.code} — {p.name}
                    </strong>
                    <div className="muted">
                      {p.daysPerYear} days/year {p.active ? "" : "(inactive)"}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <PolicyForm />
          </div>
          <div className="stack">
            <h2>Grant balance</h2>
            <GrantBalanceForm
              policies={policies.map((p) => ({ id: p.id, code: p.code, name: p.name }))}
              employees={employeeOptions}
            />
          </div>
        </>
      )}
    </section>
  );
}
