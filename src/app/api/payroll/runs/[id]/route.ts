import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, type IdContext } from "@/lib/payroll/http";
import { deleteDraft, getRun } from "@/lib/payroll/runService";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("payroll:draft");
    const { id } = await ctx.params;
    const run = await getRun(id, { id: user.id, role: user.role as Role });
    return Response.json({ run });
  } catch (err) {
    return errorResponse(err, "get payroll run");
  }
}

export async function DELETE(_request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("payroll:delete_draft");
    const { id } = await ctx.params;
    await deleteDraft(id, { id: user.id, role: user.role as Role });
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err, "delete payroll draft");
  }
}
