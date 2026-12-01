import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson, type IdContext } from "@/lib/recruitment/http";
import { listInterviews, recordInterview } from "@/lib/recruitment/pipeline";

export const dynamic = "force-dynamic";

/** Owner/HR: all interviews; manager: own only. */
export async function GET(_request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:feedback");
    const { id } = await ctx.params;
    const interviews = await listInterviews(id, { id: user.id, role: user.role as Role });
    return Response.json({ interviews });
  } catch (err) {
    return errorResponse(err, "list interviews");
  }
}

/** Owner/HR/manager: record interview feedback. */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:feedback");
    const { id } = await ctx.params;
    const body = (await readJson(request)) as Record<string, unknown>;
    const interview = await recordInterview(
      {
        applicationId: id,
        interviewerId: (body.interviewerId as string) ?? user.id,
        scheduledAt: body.scheduledAt as string | Date,
        feedback: body.feedback as string | null | undefined,
        rating: body.rating as number | null | undefined,
      },
      { id: user.id, role: user.role as Role },
    );
    return Response.json({ interview }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "record interview");
  }
}
