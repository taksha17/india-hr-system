import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { can } from "@/lib/auth/rbac";
import { createPolicy, listPolicies, upsertBalance, type CreatePolicyInput, type GrantBalanceInput } from "@/lib/time/leave/service";
import { errorResponse, readJson } from "@/lib/time/leave/http";

export const dynamic = "force-dynamic";

/** List leave policies (any leave-capable role). */
export async function GET(): Promise<Response> {
  try {
    const user = await requireAction("leave:request_own");
    const policies = await listPolicies(
      { id: user.id, role: user.role as Role },
      { activeOnly: !can(user.role as Role, "leave:manage_policies") },
    );
    return Response.json({ policies });
  } catch (err) {
    return errorResponse(err, "list leave policies");
  }
}

/**
 * Create a policy, or grant/upsert a balance when body has employeeId+policyId+leaveYear.
 * Owner/HR only (leave:manage_policies).
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("leave:manage_policies");
    const body = (await readJson(request)) as Record<string, unknown>;
    const actor = { id: user.id, role: user.role as Role };

    if (body && typeof body === "object" && "employeeId" in body && "policyId" in body && "leaveYear" in body) {
      const balance = await upsertBalance(body as GrantBalanceInput, actor);
      return Response.json({ balance }, { status: 201 });
    }

    const policy = await createPolicy(body as CreatePolicyInput, actor);
    return Response.json({ policy }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "manage leave policy");
  }
}
