import type { Role } from "@/lib/auth/rbac";
import { requireAction } from "@/lib/auth/guard";
import { errorResponse, isUuid, notFound, readJson, type IdContext } from "@/lib/employees/http";
import { getSalaryStructures, setSalaryStructure } from "@/lib/employees/service";

export const dynamic = "force-dynamic";

/** Owner/HR only (salary:read). Audited. */
export async function GET(_request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("salary:read");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const structures = await getSalaryStructures(id, { id: user.id, role: user.role as Role });
    return Response.json({ structures });
  } catch (err) {
    return errorResponse(err, "load salary");
  }
}

/** Owner/HR only (salary:write). Adds a new revision; closes the previous one. */
export async function POST(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("salary:write");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const structure = await setSalaryStructure(id, (await readJson(request)) as never, {
      id: user.id,
      role: user.role as Role,
    });
    return Response.json({ structure }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "save salary");
  }
}
