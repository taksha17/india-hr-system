import Link from "next/link";
import { and, asc, count, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { can } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";
import { getDb, schema } from "@/lib/db/client";

export const dynamic = "force-dynamic";

function currentYearMonth(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export default async function HomeDashboard() {
  const company = await getCompany();
  if (!company) redirect("/setup");
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const yearMonth = currentYearMonth();
  const isPayOps = can(user.role, "payroll:draft");
  const isManagerOps = can(user.role, "leave:approve") && !isPayOps;

  let attendanceFrozen = false;
  let payrollStatus: string | null = null;
  let pendingLeave = 0;

  if (isPayOps) {
    const db = getDb();
    const [month] = await db
      .select()
      .from(schema.attendanceMonths)
      .where(eq(schema.attendanceMonths.yearMonth, yearMonth))
      .limit(1);
    attendanceFrozen = Boolean(month?.frozenAt);

    // Monthly only — F&F/adjustment can share the month and must not drive the glance.
    // Prefer draft over locked when both exist (`draft` sorts before `locked`).
    const [run] = await db
      .select()
      .from(schema.payrollRuns)
      .where(
        and(
          eq(schema.payrollRuns.yearMonth, yearMonth),
          eq(schema.payrollRuns.kind, "monthly"),
        ),
      )
      .orderBy(asc(schema.payrollRuns.status))
      .limit(1);
    payrollStatus = run?.status ?? null;
  }

  if (can(user.role, "leave:approve")) {
    const [row] = await getDb()
      .select({ n: count() })
      .from(schema.leaveRequests)
      .where(eq(schema.leaveRequests.status, "pending"));
    pendingLeave = Number(row?.n ?? 0);
  }

  return (
    <div className="hrify-dashboard">
      <header className="hrify-page-header">
        <h1>Home</h1>
        <p className="lede">
          {company.legalName} · signed in as {user.name} ({user.role})
        </p>
      </header>

      {isPayOps ? (
        <section className="hrify-dash-section">
          <h2>Operator glance</h2>
          <p className="muted">Payroll month {yearMonth}</p>
          <ul className="hrify-blocker-list">
            {!company.rulesVerifiedAt ? (
              <li className="banner warn">
                <p>
                  Statutory rules are not verified. A CA or owner must verify before
                  payroll can lock.
                </p>
                <p>
                  <Link href="/settings">Open settings</Link>
                </p>
              </li>
            ) : (
              <li className="banner">
                <p>
                  Rules verified{" "}
                  {company.rulesVerifiedAt.toLocaleDateString("en-IN", {
                    dateStyle: "medium",
                  })}
                  .
                </p>
              </li>
            )}
            {!attendanceFrozen ? (
              <li className="banner warn">
                <p>Attendance for {yearMonth} is not frozen yet.</p>
                <p>
                  <Link href="/attendance">Go to attendance</Link>
                </p>
              </li>
            ) : (
              <li className="banner">
                <p>Attendance for {yearMonth} is frozen.</p>
              </li>
            )}
            <li className="banner">
              <p>
                Payroll run:{" "}
                {payrollStatus === "locked"
                  ? "locked"
                  : payrollStatus === "draft"
                    ? "draft in progress"
                    : "none yet"}
              </p>
              <p>
                <Link href="/payroll">Open payroll</Link>
              </p>
            </li>
          </ul>
          <div className="hrify-shortcuts">
            <Link className="btn" href="/payroll">
              Pay
            </Link>
            <Link className="btn secondary" href="/attendance">
              Time
            </Link>
            <Link className="btn secondary" href="/employees">
              People
            </Link>
          </div>
        </section>
      ) : null}

      {isManagerOps ? (
        <section className="hrify-dash-section">
          <h2>Team glance</h2>
          <ul className="hrify-blocker-list">
            <li className="banner">
              <p>
                {pendingLeave === 0
                  ? "No leave requests pending approval."
                  : `${pendingLeave} leave request${pendingLeave === 1 ? "" : "s"} pending approval.`}
              </p>
              <p>
                <Link href="/leave">Review leave</Link>
              </p>
            </li>
            <li className="banner">
              <p>Check team attendance for {yearMonth}.</p>
              <p>
                <Link href="/attendance">Open attendance</Link>
              </p>
            </li>
          </ul>
        </section>
      ) : null}

      {!isPayOps ? (
        <section className="hrify-dash-section">
          <h2>Self-service</h2>
          <p className="lede">Shortcuts for your own records.</p>
          <div className="hrify-shortcuts">
            <Link className="btn" href="/me/leave">
              Leave
            </Link>
            <Link className="btn secondary" href="/me/payslips">
              Payslips
            </Link>
            <Link className="btn secondary" href="/me/tax">
              Tax
            </Link>
            <Link className="btn secondary" href="/me/attendance">
              Attendance
            </Link>
          </div>
        </section>
      ) : null}
    </div>
  );
}
