import { requireAction } from "@/lib/auth/guard";
import { errorResponse } from "@/lib/ess/http";
import { EssValidationError } from "@/lib/ess/taxDeclaration";
import { resolveOwnEmployee } from "@/lib/ess/ownEmployee";

export const dynamic = "force-dynamic";

/** Own employee profile linked via `employees.userId`. */
export async function GET(): Promise<Response> {
  try {
    const user = await requireAction("profile:read_own");
    const me = await resolveOwnEmployee(user.id);
    if (!me) {
      throw new EssValidationError("Your account is not linked to an employee record");
    }
    return Response.json({ employee: me });
  } catch (err) {
    return errorResponse(err, "load own profile");
  }
}
