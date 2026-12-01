import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse } from "@/lib/time/leave/http";
import { LeaveValidationError, listBalancesForEmployee } from "@/lib/time/leave/service";

export const dynamic = "force-dynamic";

/** List leave balances for an employee (self / team / any for HR — enforced in service). */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireAction("leave:request_own");
    const employeeId = new URL(request.url).searchParams.get("employeeId");
    if (!employeeId) throw new LeaveValidationError("employeeId query parameter is required");
    const balances = await listBalancesForEmployee(employeeId, {
      id: user.id,
      role: user.role as Role,
    });
    return Response.json({ balances });
  } catch (err) {
    return errorResponse(err, "list leave balances");
  }
}
