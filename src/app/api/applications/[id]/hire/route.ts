import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, type IdContext } from "@/lib/recruitment/http";
import { hire, type HireOverrides } from "@/lib/recruitment/hire";

export const dynamic = "force-dynamic";

/** Owner/HR: hire from offer stage → employee + onboarding stub. */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    const { id } = await ctx.params;
    let overrides: HireOverrides = {};
    const text = await request.text();
    if (text.trim()) {
      try {
        overrides = JSON.parse(text) as HireOverrides;
      } catch {
        return Response.json({ error: "Request body must be valid JSON" }, { status: 400 });
      }
    }
    const employee = await hire(id, { id: user.id, role: user.role as Role }, overrides);
    return Response.json({ employee }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "hire candidate");
  }
}
