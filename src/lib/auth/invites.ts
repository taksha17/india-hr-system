import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { getDb, schema } from "@/lib/db/client";
import { sendMail } from "@/lib/email";
import { hashPassword } from "./password";
import { can, ROLES, type Role } from "./rbac";

export const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
export const INVITABLE_ROLES = ["hr", "manager", "employee"] as const satisfies readonly Role[];
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export class InviteError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "InviteError";
    this.status = status;
  }
}

export type InviteActor = { id: string; role: Role };

const createInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  name: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
  employeeId: z.string().uuid().optional().nullable(),
});

const passwordSchema = z.string().min(12, "Password must be at least 12 characters").max(256);

/** Stored form of an invite token — raw tokens never hit the database. */
export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function parseCreateInput(input: unknown) {
  const parsed = createInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new InviteError(parsed.error.issues[0]?.message ?? "Invalid invite", 400);
  }
  return {
    ...parsed.data,
    employeeId: parsed.data.employeeId ?? null,
  };
}

/**
 * Creates a one-time invite. Raw token is returned only via `acceptPath` / email;
 * the DB stores `tokenHash`. Role `owner` cannot be invited (bootstrap via setup).
 * Optional `employeeId` links the new user to that employee on accept (ESS).
 */
export async function createInvite(
  actor: InviteActor,
  input: { email: string; name: string; role: Role; employeeId?: string | null },
): Promise<{ id: string; acceptPath: string }> {
  if (!can(actor.role, "users:manage")) {
    throw new InviteError("Forbidden", 403);
  }

  const data = parseCreateInput(input);
  if (data.role === "owner") {
    throw new InviteError("Cannot invite role owner; use setup for the first owner", 400);
  }
  if (!(INVITABLE_ROLES as readonly string[]).includes(data.role)) {
    throw new InviteError("Invalid role", 400);
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, data.email))
    .limit(1);
  if (existing) {
    throw new InviteError("A user with that email already exists", 409);
  }

  if (data.employeeId) {
    const [employee] = await db
      .select({
        id: schema.employees.id,
        userId: schema.employees.userId,
        exitDate: schema.employees.exitDate,
      })
      .from(schema.employees)
      .where(eq(schema.employees.id, data.employeeId))
      .limit(1);
    if (!employee) {
      throw new InviteError("Employee not found", 404);
    }
    if (employee.exitDate) {
      throw new InviteError("Cannot link an exited employee", 400);
    }
    if (employee.userId) {
      throw new InviteError("Employee is already linked to a user", 409);
    }
  }

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

  const [row] = await db
    .insert(schema.userInvites)
    .values({
      email: data.email,
      name: data.name,
      role: data.role,
      tokenHash,
      expiresAt,
      employeeId: data.employeeId,
      createdBy: actor.id,
    })
    .returning({ id: schema.userInvites.id });

  const acceptPath = `/invite/${rawToken}`;
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const acceptUrl = base ? `${base}${acceptPath}` : acceptPath;

  await sendMail({
    to: data.email,
    subject: "You're invited to Hrify",
    text: [
      `Hi ${data.name},`,
      "",
      `You've been invited to Hrify as ${data.role}.`,
      "Open this link to set your password (expires in 7 days):",
      acceptUrl,
      "",
      "If you weren't expecting this, you can ignore this email.",
    ].join("\n"),
  });

  await writeAudit({
    actorId: actor.id,
    action: "user_invite.create",
    entityType: "user_invite",
    entityId: row.id,
    after: {
      email: data.email,
      name: data.name,
      role: data.role,
      employeeId: data.employeeId,
      expiresAt: expiresAt.toISOString(),
    },
  });

  return { id: row.id, acceptPath };
}

/** Public metadata for the accept page — never returns the token hash. */
export async function getInviteByToken(rawToken: string): Promise<{
  email: string;
  name: string;
  role: Role;
  expiresAt: Date;
}> {
  if (!rawToken || rawToken.length < 16) {
    throw new InviteError("Invite not found", 404);
  }
  const [invite] = await getDb()
    .select({
      email: schema.userInvites.email,
      name: schema.userInvites.name,
      role: schema.userInvites.role,
      expiresAt: schema.userInvites.expiresAt,
      acceptedAt: schema.userInvites.acceptedAt,
    })
    .from(schema.userInvites)
    .where(eq(schema.userInvites.tokenHash, hashInviteToken(rawToken)))
    .limit(1);

  if (!invite) throw new InviteError("Invite not found", 404);
  if (invite.acceptedAt) throw new InviteError("Invite already used", 410);
  if (invite.expiresAt.getTime() <= Date.now()) throw new InviteError("Invite expired", 410);

  return {
    email: invite.email,
    name: invite.name,
    role: invite.role as Role,
    expiresAt: invite.expiresAt,
  };
}

/**
 * Accepts an invite: creates the user, marks the invite accepted (single-use),
 * optionally links `employees.userId` when the invite carries `employeeId`,
 * and rejects reused / expired / unknown tokens closed (410 / 404).
 */
export async function acceptInvite(
  rawToken: string,
  password: string,
): Promise<{ userId: string }> {
  const pwd = passwordSchema.safeParse(password);
  if (!pwd.success) {
    throw new InviteError(pwd.error.issues[0]?.message ?? "Invalid password", 400);
  }
  if (!rawToken || rawToken.length < 16) {
    throw new InviteError("Invite not found", 404);
  }

  const tokenHash = hashInviteToken(rawToken);
  const db = getDb();

  const [invite] = await db
    .select()
    .from(schema.userInvites)
    .where(eq(schema.userInvites.tokenHash, tokenHash))
    .limit(1);

  if (!invite) throw new InviteError("Invite not found", 404);
  if (invite.acceptedAt) throw new InviteError("Invite already used", 410);
  if (invite.expiresAt.getTime() <= Date.now()) throw new InviteError("Invite expired", 410);
  if (invite.role === "owner") {
    // Defense in depth — DB check also rejects owner role on insert.
    throw new InviteError("Invalid invite", 400);
  }

  const [existing] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, invite.email))
    .limit(1);
  if (existing) {
    throw new InviteError("A user with that email already exists", 409);
  }

  const passwordHash = await hashPassword(pwd.data);
  const acceptedAt = new Date();

  const userId = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(schema.users)
      .values({
        email: invite.email,
        name: invite.name,
        passwordHash,
        role: invite.role,
      })
      .returning({ id: schema.users.id });

    if (invite.employeeId) {
      const [linked] = await tx
        .update(schema.employees)
        .set({ userId: user.id, updatedAt: new Date() })
        .where(
          and(
            eq(schema.employees.id, invite.employeeId),
            isNull(schema.employees.userId),
          ),
        )
        .returning({ id: schema.employees.id });
      if (!linked) {
        throw new InviteError("Employee is already linked to a user", 409);
      }
    }

    await tx
      .update(schema.userInvites)
      .set({ acceptedAt })
      .where(eq(schema.userInvites.id, invite.id));

    await writeAudit(
      {
        actorId: user.id,
        action: "user_invite.accept",
        entityType: "user_invite",
        entityId: invite.id,
        after: {
          userId: user.id,
          email: invite.email,
          role: invite.role,
          employeeId: invite.employeeId ?? null,
        },
      },
      tx,
    );

    return user.id;
  });

  return { userId };
}
