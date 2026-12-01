import { eq } from "drizzle-orm";
import { requireAction } from "@/lib/auth/guard";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema } from "@/lib/db/client";
import { errorResponse, readJson } from "@/lib/time/leave/http";
import {
  LeaveAccessError,
  LeaveValidationError,
  listPendingForActor,
  listRequestsForEmployee,
  requestLeave,
  type RequestLeaveInput,
} from "@/lib/time/leave/service";

export const dynamic = "force-dynamic";

async function ownEmployeeId(userId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.userId, userId))
    .limit(1);
  return row?.id ?? null;
}

/** List pending inbox (managers/HR) or ?employeeId=… own/team requests. */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireAction("leave:request_own");
    const actor = { id: user.id, role: user.role as Role };
    const url = new URL(request.url);
    const employeeId = url.searchParams.get("employeeId");
    const pending = url.searchParams.get("pending");

    if (pending === "1" || pending === "true") {
      await requireAction("leave:approve");
      const requests = await listPendingForActor(actor);
      return Response.json({ requests });
    }

    if (employeeId) {
      const requests = await listRequestsForEmployee(employeeId, actor);
      return Response.json({ requests });
    }

    // Default: own requests if linked to an employee record
    const me = await ownEmployeeId(user.id);
    if (!me) {
      if (can(user.role as Role, "leave:approve")) {
        const requests = await listPendingForActor(actor);
        return Response.json({ requests });
      }
      return Response.json({ requests: [] });
    }
    const requests = await listRequestsForEmployee(me, actor);
    return Response.json({ requests });
  } catch (err) {
    return errorResponse(err, "list leave requests");
  }
}

/** Submit a leave request (own, or HR on behalf of an employee). */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("leave:request_own");
    const body = (await readJson(request)) as Partial<RequestLeaveInput>;
    const actor = { id: user.id, role: user.role as Role };

    let employeeId = body.employeeId;
    if (!can(actor.role, "leave:manage_policies")) {
      const me = await ownEmployeeId(user.id);
      if (!me) throw new LeaveValidationError("Your account is not linked to an employee record");
      if (employeeId && employeeId !== me) throw new LeaveAccessError();
      employeeId = me;
    }
    if (!employeeId) throw new LeaveValidationError("employeeId is required");

    const created = await requestLeave({
      employeeId,
      policyId: body.policyId as string,
      from: body.from as string,
      to: body.to as string,
      reason: body.reason as string,
    });
    return Response.json({ request: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "request leave");
  }
}
