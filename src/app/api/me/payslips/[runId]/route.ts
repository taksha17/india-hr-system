import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse } from "@/lib/ess/http";
import { readOwnPayslipPdf } from "@/lib/ess/payslips";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ runId: string }> };

/** Download own payslip PDF for a locked run. Optional ?employeeCode= must match self. */
export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const user = await requireAction("payslip:read_own");
    const { runId } = await ctx.params;
    const url = new URL(request.url);
    const employeeCode = url.searchParams.get("employeeCode") ?? undefined;
    const buf = await readOwnPayslipPdf(
      runId,
      { id: user.id, role: user.role as Role },
      employeeCode ? { employeeCode } : undefined,
    );
    const me = await resolveOwnEmployee(user.id);
    const code = me?.employeeCode ?? "payslip";
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${code}-payslip.pdf"`,
      },
    });
  } catch (err) {
    return errorResponse(err, "download own payslip");
  }
}
