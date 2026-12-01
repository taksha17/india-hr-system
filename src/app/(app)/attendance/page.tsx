import { eq } from "drizzle-orm";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db/client";
import { listEmployees } from "@/lib/employees/service";
import {
  getMonthStatus,
  listDaysForEmployee,
  listDaysForMonth,
  payableDays,
} from "@/lib/attendance/service";
import {
  EmployeeFocusPicker,
  FreezeControls,
  ImportCsvForm,
  MonthPicker,
  SetDayForm,
} from "./attendance-actions";

export const dynamic = "force-dynamic";

function currentYearMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ yearMonth?: string; employeeId?: string }>;
}) {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  const actor = { id: user.id, role };

  const manage = can(role, "attendance:manage");
  const readTeam = can(role, "attendance:read_team");
  const correctOwn = can(role, "attendance:correct_own");

  if (!manage && !readTeam && !correctOwn) {
    return (
      <section>
        <h1>Attendance</h1>
        <p className="lede">You don&apos;t have access to attendance.</p>
      </section>
    );
  }

  const params = await searchParams;
  const yearMonth =
    params.yearMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.yearMonth)
      ? params.yearMonth
      : currentYearMonth();

  const [ownEmp] = await getDb()
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.userId, user.id))
    .limit(1);

  const month = await getMonthStatus(yearMonth);
  const frozen = !!month.frozenAt;

  const employeeOptions = manage
    ? (await listEmployees(actor)).map((e) => ({
        id: e.id,
        label: `${e.employeeCode} — ${e.firstName} ${e.lastName}`,
      }))
    : [];

  const focusEmployeeId = params.employeeId || (!manage ? ownEmp?.id : undefined);
  const days = focusEmployeeId
    ? await listDaysForEmployee(focusEmployeeId, yearMonth, actor)
    : manage
      ? await listDaysForMonth(yearMonth, actor)
      : [];

  const payable =
    focusEmployeeId && manage
      ? await payableDays(focusEmployeeId, yearMonth)
      : null;

  return (
    <section>
      <h1>Attendance</h1>
      <p className="lede">Mark days, import CSV, and freeze the month for payroll.</p>

      <div className="stack">
        <h2>Month</h2>
        <MonthPicker yearMonth={yearMonth} employeeId={focusEmployeeId} />
        {manage && (
          <EmployeeFocusPicker
            yearMonth={yearMonth}
            employeeId={focusEmployeeId}
            employees={employeeOptions}
          />
        )}
        {manage && <FreezeControls yearMonth={yearMonth} frozen={frozen} />}
      </div>

      {manage && (
        <>
          <div className="stack">
            <h2>Set day</h2>
            <SetDayForm employees={employeeOptions} frozen={frozen} />
          </div>
          <div className="stack">
            <h2>Import CSV</h2>
            <ImportCsvForm frozen={frozen} />
          </div>
        </>
      )}

      {manage && !focusEmployeeId && (
        <p className="muted">Select an employee above to see payable days for this month.</p>
      )}

      {payable && (
        <div className="stack">
          <h2>Payable days</h2>
          <p>
            <strong>{payable.days}</strong> payable day{payable.days === 1 ? "" : "s"}
            {payable.gaps.length > 0 ? (
              <span className="muted"> · {payable.gaps.length} gap(s)</span>
            ) : null}
          </p>
          {payable.gaps.length > 0 && payable.gaps.length <= 31 && (
            <p className="muted">Gaps: {payable.gaps.join(", ")}</p>
          )}
        </div>
      )}

      <div className="stack">
        <h2>Calendar marks — {yearMonth}</h2>
        {days.length === 0 ? (
          <div className="empty">
            <h3>No marks yet</h3>
            <p>Import a CSV or set days manually for this month.</p>
          </div>
        ) : (
          <ul className="list">
            {days.map((d) => (
              <li key={d.id}>
                <strong>
                  {d.employeeCode ? `${d.employeeCode} · ` : ""}
                  {d.employeeName ? `${d.employeeName} · ` : ""}
                  {d.date}
                </strong>
                <div>{d.status}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
