import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson, type IdContext } from "@/lib/recruitment/http";
import { advanceStage } from "@/lib/recruitment/pipeline";

export const dynamic = "force-dynamic";

/** Owner/HR: body `{ stage }` — forward funnel or reject. */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    const { id } = await ctx.params;
    const body = (await readJson(request)) as { stage?: string };
    const result = await advanceStage(id, body?.stage ?? "", { id: user.id, role: user.role as Role });
    return Response.json(result);
  } catch (err) {
    return errorResponse(err, "advance stage");
  }
}
