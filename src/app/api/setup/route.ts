import { count } from "drizzle-orm";
import { z } from "zod";
import { hashPassword } from "@/lib/auth/password";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db/client";
import { isSingletonViolation } from "@/lib/db/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  companyName: z.string().trim().min(1).max(200),
  ownerName: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(12, "Password must be at least 12 characters").max(256),
  financialYearStartMonth: z.number().int().min(1).max(12).default(4),
});

/** First-run wizard: creates the single company and its owner. Locked once a company exists. */
export async function POST(request: Request): Promise<Response> {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }
  const input = parsed.data;
  const db = getDb();

  const [{ n }] = await db.select({ n: count() }).from(schema.companies);
  if (n > 0) {
    return Response.json({ error: "Setup already completed" }, { status: 409 });
  }

  const passwordHash = await hashPassword(input.password);

  let ownerId: string;
  try {
    ownerId = await db.transaction(async (tx) => {
      // companies.singleton is UNIQUE: a concurrent second setup fails here.
      await tx.insert(schema.companies).values({
        legalName: input.companyName,
        financialYearStartMonth: input.financialYearStartMonth,
      });
      const [owner] = await tx
        .insert(schema.users)
        .values({
          email: input.email,
          name: input.ownerName,
          passwordHash,
          role: "owner",
        })
        .returning({ id: schema.users.id });
      return owner.id;
    });
  } catch (err) {
    if (isSingletonViolation(err)) {
      return Response.json({ error: "Setup already completed" }, { status: 409 });
    }
    console.error("setup failed", err);
    return Response.json({ error: "Setup failed. Check server logs." }, { status: 500 });
  }

  await setSessionCookie(await createSession(ownerId));
  return Response.json({ ok: true }, { status: 201 });
}
