import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";
import {
  listBalancesForEmployee,
  listPolicies,
  listRequestsForEmployee,
} from "@/lib/leave/service";
import { RequestLeaveForm } from "@/app/(app)/leave/leave-actions";

export const dynamic = "force-dynamic";

export default async function MeLeavePage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  const actor = { id: user.id, role };

  if (!can(role, "leave:request_own")) {
    return (
      <section>
        <h1>My leave</h1>
        <p className="lede">You don&apos;t have access to request leave.</p>
      </section>
    );
  }

  const me = await resolveOwnEmployee(user.id);
  const policies = await listPolicies(actor, { activeOnly: true });
  const ownRequests = me ? await listRequestsForEmployee(me.id, actor) : [];
  const ownBalances = me ? await listBalancesForEmployee(me.id, actor) : [];

  return (
    <section>
      <h1>My leave</h1>
      <p className="lede">Request time off and review your balances.</p>

      {!me && (
        <p className="muted">Your account is not linked to an employee record.</p>
      )}

      {me && (
        <div className="stack">
          <h2>Your balances</h2>
          {ownBalances.length === 0 ? (
            <p className="muted">No leave balances yet. Ask HR to grant an entitlement.</p>
          ) : (
            <ul className="list">
              {ownBalances.map((b) => (
                <li key={b.id}>
                  <strong>
                    {b.policyCode ?? "Policy"} — {b.policyName}
                  </strong>
                  <div>
                    {b.daysRemaining} day{b.daysRemaining === "1" ? "" : "s"} remaining
                    <span className="muted"> · leave year {b.leaveYear}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="stack">
        <h2>Request leave</h2>
        <RequestLeaveForm
          policies={policies.map((p) => ({ id: p.id, code: p.code, name: p.name }))}
          employeeId={me?.id}
        />
      </div>

      {me && ownRequests.length > 0 && (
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
    </section>
  );
}
