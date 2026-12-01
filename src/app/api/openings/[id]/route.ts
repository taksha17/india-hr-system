import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson, type IdContext } from "@/lib/recruitment/http";
import { getOpening, listApplications, updateOpening } from "@/lib/recruitment/openings";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

/** Owner/HR only: the opening plus its applications (no resume bytes). */
export async function GET(_request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    const { id } = await params;
    if (!UUID.test(id)) return notFound();
    const actor = { id: user.id, role: user.role as Role };
    const opening = await getOpening(id, actor);
    return Response.json({ opening, applications: await listApplications(id, actor) });
  } catch (err) {
    return errorResponse(err, "load opening");
  }
}

/** Owner/HR only. Edit fields and/or set `status` to "open" | "closed". */
export async function PATCH(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    const { id } = await params;
    if (!UUID.test(id)) return notFound();
    const opening = await updateOpening(id, await readJson(request), { id: user.id, role: user.role as Role });
    return Response.json({ opening });
  } catch (err) {
    return errorResponse(err, "update opening");
  }
}
