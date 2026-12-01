import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: null as null | { role: string }, rows: [] as unknown[] }));

vi.mock("@/lib/auth/session", async () => {
  class AuthError extends Error {
    constructor(public readonly status: 401 | 403, message: string) {
      super(message);
    }
  }
  return {
    AuthError,
    authErrorResponse: (e: unknown) =>
      e instanceof AuthError ? Response.json({ error: e.message }, { status: e.status }) : null,
    requireUser: async (roles?: string[]) => {
      if (!state.user) throw new AuthError(401, "Not signed in");
      if (roles && !roles.includes(state.user.role)) throw new AuthError(403, "Forbidden");
      return state.user;
    },
  };
});
vi.mock("@/lib/db/client", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy", "limit"]) q[m] = () => q;
  q.offset = () => Promise.resolve(state.rows);
  return { getDb: () => ({ select: () => q }), schema: { auditEvents: {} } };
});

import { GET } from "./route";

const req = (qs = "") => new Request(`http://x/api/audit${qs}`);

describe("GET /api/audit", () => {
  beforeEach(() => {
    state.user = null;
    state.rows = [{ id: "a1", action: "vault:read" }];
  });

  it("401 when signed out", async () => {
    expect((await GET(req())).status).toBe(401);
  });

  it.each(["manager", "employee"])("403 for %s", async (role) => {
    state.user = { role };
    expect((await GET(req())).status).toBe(403);
  });

  it.each(["owner", "hr"])("200 for %s", async (role) => {
    state.user = { role };
    const res = await GET(req("?limit=9999&offset=abc"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: state.rows, limit: 200, offset: 0 });
  });
});
