import { requireAction } from "@/lib/auth/guard";
import { can, type Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/time/attendance/http";
import {
  AttendanceValidationError,
  getMonthStatus,
  listDaysForEmployee,
  listDaysForMonth,
  payableDays,
  setAttendanceDay,
  type SetAttendanceDayInput,
} from "@/lib/time/attendance/service";

export const dynamic = "force-dynamic";

/** List attendance for ?yearMonth=&employeeId= (optional) or month overview for HR. */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireAction("attendance:correct_own");
    const actor = { id: user.id, role: user.role as Role };
    const url = new URL(request.url);
    const yearMonth = url.searchParams.get("yearMonth");
    if (!yearMonth) throw new AttendanceValidationError("yearMonth is required (YYYY-MM)");

    const employeeId = url.searchParams.get("employeeId");
    const wantPayable = url.searchParams.get("payable") === "1" || url.searchParams.get("payable") === "true";
    const month = await getMonthStatus(yearMonth);

    if (wantPayable) {
      if (!employeeId) throw new AttendanceValidationError("employeeId is required for payable days");
      if (!can(actor.role, "attendance:manage") && !can(actor.role, "attendance:read_team")) {
        await requireAction("attendance:manage");
      }
      const payable = await payableDays(employeeId, yearMonth);
      return Response.json({ month, payable });
    }

    if (employeeId) {
      const days = await listDaysForEmployee(employeeId, yearMonth, actor);
      return Response.json({ month, days });
    }

    if (can(actor.role, "attendance:manage")) {
      const days = await listDaysForMonth(yearMonth, actor);
      return Response.json({ month, days });
    }

    throw new AttendanceValidationError("employeeId is required");
  } catch (err) {
    return errorResponse(err, "list attendance");
  }
}

/** Set/upsert a single attendance day (HR). */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("attendance:manage");
    const body = (await readJson(request)) as Partial<SetAttendanceDayInput>;
    const day = await setAttendanceDay(
      {
        employeeId: body.employeeId as string,
        date: body.date as string,
        status: body.status as SetAttendanceDayInput["status"],
      },
      { id: user.id, role: user.role as Role },
    );
    return Response.json({ day }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "set attendance day");
  }
}
