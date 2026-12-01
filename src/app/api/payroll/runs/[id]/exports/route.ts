import { requireAction } from "@/lib/auth/guard";
import { generateExports } from "@/lib/payroll/exports";
import { errorResponse, readJson, type IdContext } from "@/lib/payroll/http";

export const dynamic = "force-dynamic";

/**
 * Re-run exporters for a locked payroll run (e.g. after a failed post-lock export).
 * Body optional: `{ "notify": true }` to send payslip-ready mail if not yet notified.
 * Default notify=false so PDF regen does not re-email.
 */
export async function POST(request: Request, ctx: IdContext): Promise<Response> {
  try {
    await requireAction("payroll:filings");
    const { id } = await ctx.params;
    let notify = false;
    if (request.headers.get("content-type")?.includes("application/json")) {
      const body = (await readJson(request)) as { notify?: unknown };
      notify = body?.notify === true;
    }
    await generateExports(id, { notify });
    return Response.json({ ok: true, runId: id, notify });
  } catch (err) {
    return errorResponse(err, "regenerate payroll exports");
  }
}
