import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse } from "@/lib/ess/http";
import { listOwnPayslips } from "@/lib/ess/payslips";

export const dynamic = "force-dynamic";

/** List locked-run payslips for the signed-in employee. */
export async function GET(): Promise<Response> {
  try {
    const user = await requireAction("payslip:read_own");
    const payslips = await listOwnPayslips({ id: user.id, role: user.role as Role });
    return Response.json({ payslips });
  } catch (err) {
    return errorResponse(err, "list own payslips");
  }
}
