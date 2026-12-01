import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse } from "@/lib/payroll/http";
import { markRulesVerified } from "@/lib/payroll/runService";

export const dynamic = "force-dynamic";

/** Owner-only: set companies.rulesVerifiedAt after CA review of rule YAML. */
export async function POST(): Promise<Response> {
  try {
    const user = await requireAction("company:manage");
    const result = await markRulesVerified({ id: user.id, role: user.role as Role });
    return Response.json(result);
  } catch (err) {
    return errorResponse(err, "mark rules verified");
  }
}