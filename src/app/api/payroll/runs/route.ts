import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/payroll/http";
import { createDraft, listRuns, PayrollValidationError } from "@/lib/payroll/runService";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const user = await requireAction("payroll:draft");
    const runs = await listRuns({ id: user.id, role: user.role as Role });
    return Response.json({ runs });
  } catch (err) {
    return errorResponse(err, "list payroll runs");
  }
}

/** Body: { yearMonth: "YYYY-MM" } */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("payroll:draft");
    const body = (await readJson(request)) as { yearMonth?: string };
    if (!body.yearMonth) throw new PayrollValidationError("yearMonth is required");
    const run = await createDraft(body.yearMonth, { id: user.id, role: user.role as Role });
    return Response.json({ run }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "create payroll draft");
  }
}
