import { requireAction } from "@/lib/auth/guard";
import { errorResponse, isUuid, readJson, type IdContext } from "@/lib/time/leave/http";
import { decideLeave, LeaveValidationError, type LeaveDecision } from "@/lib/time/leave/service";

export const dynamic = "force-dynamic";

/** Approve or reject a pending leave request (manager of employee, or HR/owner). */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("leave:approve");
    const { id } = await ctx.params;
    if (!isUuid(id)) return Response.json({ error: "Not found" }, { status: 404 });

    const body = (await readJson(request)) as { decision?: string };
    const decision = body?.decision;
    if (decision !== "approved" && decision !== "rejected") {
      throw new LeaveValidationError("decision must be approved or rejected");
    }

    const updated = await decideLeave(id, decision as LeaveDecision, user.id);
    return Response.json({ request: updated });
  } catch (err) {
    return errorResponse(err, "decide leave");
  }
}
