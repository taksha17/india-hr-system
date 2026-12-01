import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse } from "@/lib/ess/http";
import { EssValidationError } from "@/lib/ess/taxDeclaration";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";
import { getMonthStatus, listDaysForEmployee } from "@/lib/time/attendance/service";

export const dynamic = "force-dynamic";

/** Own attendance for ?yearMonth=YYYY-MM. */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireAction("attendance:correct_own");
    const actor = { id: user.id, role: user.role as Role };
    const url = new URL(request.url);
    const yearMonth = url.searchParams.get("yearMonth");
    if (!yearMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
      throw new EssValidationError("yearMonth is required (YYYY-MM)");
    }
    const me = await resolveOwnEmployee(user.id);
    if (!me) {
      throw new EssValidationError("Your account is not linked to an employee record");
    }
    const month = await getMonthStatus(yearMonth);
    const days = await listDaysForEmployee(me.id, yearMonth, actor);
    return Response.json({ month, days, employeeId: me.id });
  } catch (err) {
    return errorResponse(err, "list own attendance");
  }
}
