import { eq } from "drizzle-orm";
import { z } from "zod";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { allowAttempt, resetAttempts } from "@/lib/auth/rate-limit";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db/client";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(256),
});

let dummyHash: Promise<string> | undefined;

export async function POST(request: Request): Promise<Response> {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Email and password are required" }, { status: 400 });
  }
  const { email, password } = parsed.data;

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const key = `${ip}:${email}`;
  if (!allowAttempt(key)) {
    return Response.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  }

  const [user] = await getDb()
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);

  // Always run one verification so unknown emails cost the same as wrong passwords.
  dummyHash ??= hashPassword("not-a-real-password");
  const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));

  if (!user || !user.active || !ok) {
    return Response.json({ error: "Invalid email or password" }, { status: 401 });
  }

  resetAttempts(key);
  await setSessionCookie(await createSession(user.id));
  return Response.json({ ok: true });
}
