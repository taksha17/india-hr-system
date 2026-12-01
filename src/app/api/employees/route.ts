import { requireUser } from "@/lib/auth/session";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/employees/http";
import { createEmployee, listEmployees } from "@/lib/employees/service";
import { requireAction } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

/** Owner/HR: everyone. Manager: direct reports. Public (non-sensitive) fields only. */
export async function GET(_request: Request): Promise<Response> {
  try {
    const user = await requireUser();
    const employees = await listEmployees({ id: user.id, role: user.role as Role });
    return Response.json({ employees });
  } catch (err) {
    return errorResponse(err, "list employees");
  }
}

/** Owner/HR only. Requires joinDate and workState (IN state code). */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("employees:manage");
    const employee = await createEmployee((await readJson(request)) as never, {
      id: user.id,
      role: user.role as Role,
    });
    return Response.json({ employee }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "create employee");
  }
}
