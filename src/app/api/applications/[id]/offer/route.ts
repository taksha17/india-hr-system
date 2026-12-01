import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson, type IdContext } from "@/lib/recruitment/http";
import { sendOffer, type OfferTermsInput } from "@/lib/recruitment/pipeline";

export const dynamic = "force-dynamic";

/** Owner/HR: record offer terms, email candidate, set stage to offer. */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    const { id } = await ctx.params;
    const terms = (await readJson(request)) as OfferTermsInput;
    const result = await sendOffer(id, terms, { id: user.id, role: user.role as Role });
    return Response.json(result, { status: 201 });
  } catch (err) {
    return errorResponse(err, "send offer");
  }
}
