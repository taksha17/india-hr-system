import { z } from "zod";
import {
  acceptInvite,
  getInviteByToken,
  InviteError,
} from "@/lib/auth/invites";
import { createSession, setSessionCookie } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const acceptBodySchema = z.object({
  password: z.string().min(12, "Password must be at least 12 characters").max(256),
});

function inviteErrorResponse(err: unknown, what: string): Response {
  if (err instanceof InviteError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

type Ctx = { params: Promise<{ token: string }> };

/** Public: invite metadata for the accept page (no token hash). */
export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { token } = await ctx.params;
    const invite = await getInviteByToken(token);
    return Response.json({
      email: invite.email,
      name: invite.name,
      role: invite.role,
      expiresAt: invite.expiresAt.toISOString(),
    });
  } catch (err) {
    return inviteErrorResponse(err, "load invite");
  }
}

/** Public: set password, create user, mark invite accepted, sign in. */
export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { token } = await ctx.params;
    const parsed = acceptBodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid input" },
        { status: 400 },
      );
    }
    const { userId } = await acceptInvite(token, parsed.data.password);
    await setSessionCookie(await createSession(userId));
    return Response.json({ ok: true, userId }, { status: 201 });
  } catch (err) {
    return inviteErrorResponse(err, "accept invite");
  }
}
