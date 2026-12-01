import { and, desc, eq, type SQL } from "drizzle-orm";
import { authErrorResponse, requireUser } from "@/lib/auth/session";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema } from "@/lib/db/client";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function intParam(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/** Owner/HR only. Newest first. Filters: entityType, entityId, actorId, action. */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireUser(["owner", "hr"]);
    if (!can(user.role as Role, "audit:read")) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const sp = new URL(request.url).searchParams;
    const filters: SQL[] = [];
    const entityType = sp.get("entityType");
    const entityId = sp.get("entityId");
    const actorId = sp.get("actorId");
    const action = sp.get("action");
    if (entityType) filters.push(eq(schema.auditEvents.entityType, entityType));
    if (entityId) filters.push(eq(schema.auditEvents.entityId, entityId));
    if (actorId) filters.push(eq(schema.auditEvents.actorId, actorId));
    if (action) filters.push(eq(schema.auditEvents.action, action));

    const limit = intParam(sp.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
    const offset = intParam(sp.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);

    const events = await getDb()
      .select()
      .from(schema.auditEvents)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(schema.auditEvents.createdAt), desc(schema.auditEvents.id))
      .limit(limit)
      .offset(offset);

    return Response.json({ events, limit, offset });
  } catch (err) {
    const res = authErrorResponse(err);
    if (res) return res;
    console.error("audit list failed", err);
    return Response.json({ error: "Could not load audit log" }, { status: 500 });
  }
}
