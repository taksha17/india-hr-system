import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/ess/http";
import { EssAccessError, EssValidationError } from "@/lib/ess/taxDeclaration";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";
import {
  listBalancesForEmployee,
  listRequestsForEmployee,
  requestLeave,
  type RequestLeaveInput,
} from "@/lib/time/leave/service";

export const dynamic = "force-dynamic";

/** Own leave balances + requests. */
export async function GET(): Promise<Response> {
  try {
    const user = await requireAction("leave:request_own");
    const actor = { id: user.id, role: user.role as Role };
    const me = await resolveOwnEmployee(user.id);
    if (!me) {
      return Response.json({ employeeId: null, balances: [], requests: [] });
    }
    const [balances, requests] = await Promise.all([
      listBalancesForEmployee(me.id, actor),
      listRequestsForEmployee(me.id, actor),
    ]);
    return Response.json({ employeeId: me.id, balances, requests });
  } catch (err) {
    return errorResponse(err, "list own leave");
  }
}

/** Request leave for the linked employee only. */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("leave:request_own");
    const body = (await readJson(request)) as Partial<RequestLeaveInput>;
    const me = await resolveOwnEmployee(user.id);
    if (!me) {
      throw new EssValidationError("Your account is not linked to an employee record");
    }
    if (body.employeeId && body.employeeId !== me.id) {
      throw new EssAccessError();
    }
    const created = await requestLeave({
      employeeId: me.id,
      policyId: body.policyId as string,
      from: body.from as string,
      to: body.to as string,
      reason: body.reason as string,
    });
    return Response.json({ request: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "request own leave");
  }
}
