import { requireAction } from "@/lib/auth/guard";
import { generateExports } from "@/lib/payroll/exports";
import { errorResponse, readJson, type IdContext } from "@/lib/payroll/http";

export const dynamic = "force-dynamic";

/**
 * Re-run exporters for a locked payroll run (e.g. after a failed post-lock export).
 * Payslip-ready email is sent automatically when `.payslip-notified` is still
 * missing (first successful export); skipped once the marker exists.
 */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    const user = await requireAction("payroll:filings");
    const { id } = await ctx.params;
    // Accept optional JSON body for forward-compat; email follows marker rule.
    if (request.headers.get("content-type")?.includes("application/json")) {
      await readJson(request).catch(() => ({}));
    }
    await generateExports(id, { actorId: user.id });
    return Response.json({ ok: true, runId: id });
  } catch (err) {
    return errorResponse(err, "regenerate payroll exports");
  }
}
