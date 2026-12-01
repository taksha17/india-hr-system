import { z } from "zod";
import { requireAction } from "@/lib/auth/guard";
import { createInvite, InviteError, INVITABLE_ROLES } from "@/lib/auth/invites";
import { authErrorResponse } from "@/lib/auth/session";
import type { Role } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  name: z.string().trim().min(1).max(200),
  role: z.enum(INVITABLE_ROLES),
  employeeId: z.string().uuid().optional().nullable(),
});

function inviteErrorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (err instanceof InviteError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

/** Owner/HR (`users:manage`). Creates an invite and emails the accept link. */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("users:manage");
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid input" },
        { status: 400 },
      );
    }
    const result = await createInvite(
      { id: user.id, role: user.role as Role },
      parsed.data,
    );
    return Response.json(
      { id: result.id, acceptPath: result.acceptPath },
      { status: 201 },
    );
  } catch (err) {
    return inviteErrorResponse(err, "create invite");
  }
}
