import type { Role } from "@/lib/auth/rbac";
import { requireAction } from "@/lib/auth/guard";
import { requireUser } from "@/lib/auth/session";
import { errorResponse, isUuid, notFound, readJson, type IdContext } from "@/lib/employees/http";
import { getEmployeeForActor, getEmployeeFull, updateEmployee } from "@/lib/employees/service";

export const dynamic = "force-dynamic";

/**
 * Default: the public DTO, scoped to what the caller may see (never vault or
 * salary). `?full=1` adds vault + salary and is owner/HR only: any other role
 * gets 403 before the full DTO is built.
 */
export async function GET(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const { id } = await params;
    const wantFull = new URL(request.url).searchParams.get("full") === "1";
    const user = wantFull ? await requireAction("vault:read") : await requireUser();
    if (wantFull) await requireAction("salary:read");
    if (!isUuid(id)) return notFound();
    const actor = { id: user.id, role: user.role as Role };

    if (wantFull) return Response.json({ employee: await getEmployeeFull(id, actor) });
    const employee = await getEmployeeForActor(id, actor);
    return employee ? Response.json({ employee }) : notFound();
  } catch (err) {
    return errorResponse(err, "load employee");
  }
}

/** Owner/HR only. Partial update; exit is recorded via exitDate. */
export async function PATCH(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("employees:manage");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const employee = await updateEmployee(id, (await readJson(request)) as never, {
      id: user.id,
      role: user.role as Role,
    });
    return Response.json({ employee });
  } catch (err) {
    return errorResponse(err, "update employee");
  }
}
