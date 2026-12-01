import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/time/attendance/http";
import {
  AttendanceValidationError,
  freezeMonth,
  getMonthStatus,
  unfreezeMonth,
} from "@/lib/time/attendance/service";

export const dynamic = "force-dynamic";

/** Freeze or unfreeze a month. Body: { yearMonth, frozen: boolean }. */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("attendance:manage");
    const body = (await readJson(request)) as { yearMonth?: string; frozen?: boolean };
    if (!body.yearMonth) throw new AttendanceValidationError("yearMonth is required");
    if (typeof body.frozen !== "boolean") {
      throw new AttendanceValidationError("frozen must be a boolean");
    }
    const actor = { id: user.id, role: user.role as Role };
    if (body.frozen) await freezeMonth(body.yearMonth, actor);
    else await unfreezeMonth(body.yearMonth, actor);
    const month = await getMonthStatus(body.yearMonth);
    return Response.json({ month });
  } catch (err) {
    return errorResponse(err, "freeze attendance month");
  }
}
