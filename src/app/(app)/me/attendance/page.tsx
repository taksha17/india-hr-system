import Link from "next/link";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getMonthStatus, listDaysForEmployee } from "@/lib/attendance/service";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";

export const dynamic = "force-dynamic";

function currentYearMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function MeAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ yearMonth?: string }>;
}) {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  const actor = { id: user.id, role };

  if (!can(role, "attendance:correct_own")) {
    return (
      <section>
        <h1>My attendance</h1>
        <p className="lede">You don&apos;t have access to attendance.</p>
      </section>
    );
  }

  const params = await searchParams;
  const yearMonth =
    params.yearMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.yearMonth)
      ? params.yearMonth
      : currentYearMonth();

  const me = await resolveOwnEmployee(user.id);
  const month = await getMonthStatus(yearMonth);
  const days = me ? await listDaysForEmployee(me.id, yearMonth, actor) : [];

  const [y, m] = yearMonth.split("-").map(Number);
  const prev = m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, "0")}`;
  const next = m === 12 ? `${y! + 1}-01` : `${y}-${String(m! + 1).padStart(2, "0")}`;

  return (
    <section>
      <h1>My attendance</h1>
      <p className="lede">Your marks for {yearMonth}.</p>

      <p>
        <Link href={`/me/attendance?yearMonth=${prev}`}>← Prev</Link>
        {" · "}
        <Link href={`/me/attendance?yearMonth=${next}`}>Next →</Link>
      </p>

      {month.frozenAt && <p className="muted">This month is frozen.</p>}

      {!me ? (
        <p className="muted">Your account is not linked to an employee record.</p>
      ) : days.length === 0 ? (
        <div className="empty">
          <h3>No marks</h3>
          <p>No attendance rows for this month yet.</p>
        </div>
      ) : (
        <ul className="list">
          {days.map((d) => (
            <li key={d.id}>
              <strong>{d.date}</strong> — {d.status}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
