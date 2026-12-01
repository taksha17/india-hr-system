import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/recruitment/http";
import { createOpening, listOpenings } from "@/lib/recruitment/openings";

export const dynamic = "force-dynamic";

/** Owner/HR only: every opening (open and closed). */
export async function GET(): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    return Response.json({ openings: await listOpenings({ id: user.id, role: user.role as Role }) });
  } catch (err) {
    return errorResponse(err, "list openings");
  }
}

/** Owner/HR only. Body: title, location, description, salaryRange?, status? (default open). */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("recruitment:manage");
    const opening = await createOpening(await readJson(request), { id: user.id, role: user.role as Role });
    return Response.json({ opening }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "create opening");
  }
}
