import { createHmac, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb, schema } from "@/lib/db/client";
import type { User } from "@/lib/db/schema";
import { ROLES, type Role } from "./rbac";

export const SESSION_COOKIE = "hr_session";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters");
  }
  return s;
}

/** Stored form of a session token: raw tokens never hit the database. */
export function hashToken(token: string): string {
  return createHmac("sha256", secret()).update(token).digest("hex");
}

function cookieSecure(): boolean {
  return process.env.COOKIE_SECURE === "true";
}

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cookieSecure(),
    path: "/",
    expires,
  };
}

/** Creates a session row and returns the raw token (to be set as a cookie). */
export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await getDb()
    .insert(schema.sessions)
    .values({
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });
  return token;
}

export async function destroySession(token: string): Promise<void> {
  await getDb().delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(token)));
}

/** Sets the session cookie on the current response (route handlers / server actions). */
export async function setSessionCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, sessionCookieOptions(new Date(Date.now() + SESSION_TTL_MS)));
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, "", sessionCookieOptions(new Date(0)));
}

export async function getCurrentUser(): Promise<User | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await getDb()
    .select({ user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(
      and(
        eq(schema.sessions.tokenHash, hashToken(token)),
        gt(schema.sessions.expiresAt, new Date()),
        eq(schema.users.active, true),
      ),
    )
    .limit(1);
  return rows[0]?.user ?? null;
}

/**
 * Returns the signed-in user or throws AuthError (401 not signed in,
 * 403 role not allowed). API routes should catch with `authErrorResponse`.
 */
export async function requireUser(role?: Role | Role[]): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError(401, "Not signed in");
  if (role !== undefined) {
    const allowed: readonly Role[] = Array.isArray(role) ? role : [role];
    if (!allowed.includes(user.role as Role) || !ROLES.includes(user.role as Role)) {
      throw new AuthError(403, "Forbidden");
    }
  }
  return user;
}

export function authErrorResponse(err: unknown): Response | null {
  if (err instanceof AuthError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  return null;
}
