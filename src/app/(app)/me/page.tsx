import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";

export const dynamic = "force-dynamic";

export default async function MePage() {
  const user = (await getCurrentUser())!;
  const me = await resolveOwnEmployee(user.id);

  return (
    <section>
      <h1>My self-service</h1>
      <p className="lede">Leave, attendance, payslips, and tax declarations for your account.</p>

      {!me ? (
        <p className="muted">
          Your login is not linked to an employee record yet. Ask HR to link{" "}
          <code>employees.userId</code> to your user.
        </p>
      ) : (
        <div className="stack">
          <h2>
            {me.firstName} {me.lastName}
          </h2>
          <p>
            <strong>{me.employeeCode}</strong>
            {me.designation ? ` · ${me.designation}` : ""}
            {me.department ? ` · ${me.department}` : ""}
          </p>
          <p className="muted">
            Joined {me.joinDate} · work state {me.workState}
            {me.workEmail ? ` · ${me.workEmail}` : ""}
          </p>
        </div>
      )}

      <ul className="list">
        <li>
          <Link href="/me/leave">Leave</Link> — request time off and see balances
        </li>
        <li>
          <Link href="/me/attendance">Attendance</Link> — view your month marks
        </li>
        <li>
          <Link href="/me/payslips">Payslips</Link> — download locked payslip PDFs
        </li>
        <li>
          <Link href="/me/tax">Tax declaration</Link> — regime and exemptions for the FY
        </li>
      </ul>
    </section>
  );
}
