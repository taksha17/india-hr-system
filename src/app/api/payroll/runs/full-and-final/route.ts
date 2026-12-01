import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/pay/http";
import {
  createFullAndFinalDraft,
  PayrollValidationError,
} from "@/lib/pay/runService";

export const dynamic = "force-dynamic";

/**
 * Body: {
 *   yearMonth: "YYYY-MM",
 *   employeeId: string,
 *   noticePay?: number,
 *   leaveEncashment?: number,
 *   gratuityWage?: number
 * }
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("payroll:draft");
    const body = (await readJson(request)) as {
      yearMonth?: string;
      employeeId?: string;
      noticePay?: number;
      leaveEncashment?: number;
      gratuityWage?: number;
    };
    if (!body.yearMonth) throw new PayrollValidationError("yearMonth is required");
    if (!body.employeeId) throw new PayrollValidationError("employeeId is required");
    const run = await createFullAndFinalDraft(
      { id: user.id, role: user.role as Role },
      {
        yearMonth: body.yearMonth,
        employeeId: body.employeeId,
        noticePay: body.noticePay,
        leaveEncashment: body.leaveEncashment,
        gratuityWage: body.gratuityWage,
      },
    );
    return Response.json({ run }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "create full-and-final draft");
  }
}
