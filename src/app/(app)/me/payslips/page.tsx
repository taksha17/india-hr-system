import Link from "next/link";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { listOwnPayslips } from "@/lib/ess/payslips";

export const dynamic = "force-dynamic";

export default async function MePayslipsPage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;

  if (!can(role, "payslip:read_own")) {
    return (
      <section>
        <h1>My payslips</h1>
        <p className="lede">You don&apos;t have access to payslips.</p>
      </section>
    );
  }

  const payslips = await listOwnPayslips({ id: user.id, role });

  return (
    <section>
      <h1>My payslips</h1>
      <p className="lede">Download PDFs from locked payroll runs.</p>

      {payslips.length === 0 ? (
        <div className="empty">
          <h3>No payslips yet</h3>
          <p>Payslips appear here after HR locks a payroll run that includes you.</p>
        </div>
      ) : (
        <ul className="list">
          {payslips.map((p) => (
            <li key={p.runId}>
              <strong>{p.yearMonth}</strong>
              <div>
                Net pay ₹ {p.netPay}{" "}
                <Link href={`/api/me/payslips/${p.runId}`}>Download PDF</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
