import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, type IdContext } from "@/lib/payroll/http";
import { createAdjustment } from "@/lib/payroll/runService";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("payroll:draft");
    const { id } = await ctx.params;
    const run = await createAdjustment(id, { id: user.id, role: user.role as Role });
    return Response.json({ run }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "create payroll adjustment");
  }
}
