import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: null as null | { id: string; role: string } }));
const svc = vi.hoisted(() => ({
  listOpenings: vi.fn(),
  createOpening: vi.fn(),
  getOpening: vi.fn(),
  updateOpening: vi.fn(),
  listApplications: vi.fn(),
}));
const apply = vi.hoisted(() => ({ submitApplication: vi.fn() }));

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
    requireUser: async () => {
      if (!state.user) throw new AuthError(401, "Not signed in");
      return state.user;
    },
  };
});
vi.mock("@/lib/recruitment/openings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/recruitment/openings")>()),
  ...svc,
}));
vi.mock("@/lib/recruitment/apply", () => apply);
vi.mock("@/lib/db/client", async () => ({ getDb: () => ({}), schema: await import("@/lib/db/schema") }));

import { GET as listRoute, POST as createRoute } from "./route";
import { GET as getRoute, PATCH as patchRoute } from "./[id]/route";
import { POST as applyRoute } from "../careers/[slug]/apply/route";
import { OpeningClosedError, RecruitmentValidationError } from "@/lib/recruitment/openings";
import { UploadError } from "@/lib/uploads";

const id = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown) =>
  new Request("http://x/api/openings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  state.user = null;
  Object.values(svc).forEach((f) => f.mockReset());
  apply.submitApplication.mockReset();
});

describe("openings CRUD rbac", () => {
  it("401 when signed out", async () => {
    expect((await listRoute()).status).toBe(401);
    expect((await createRoute(json({}))).status).toBe(401);
  });

  it.each(["manager", "employee"])("403 for %s on every openings route", async (role) => {
    state.user = { id: "u", role };
    const ctx = { params: Promise.resolve({ id }) };
    expect((await listRoute()).status).toBe(403);
    expect((await createRoute(json({}))).status).toBe(403);
    expect((await getRoute(new Request("http://x"), ctx)).status).toBe(403);
    expect((await patchRoute(json({ status: "closed" }), ctx)).status).toBe(403);
    Object.values(svc).forEach((f) => expect(f).not.toHaveBeenCalled());
  });

  it.each(["owner", "hr"])("%s can list, create and close", async (role) => {
    state.user = { id: "u", role };
    svc.listOpenings.mockResolvedValue([]);
    svc.createOpening.mockResolvedValue({ id, slug: "a-1" });
    svc.updateOpening.mockResolvedValue({ id, status: "closed" });
    expect(await (await listRoute()).json()).toEqual({ openings: [] });
    const created = await createRoute(json({ title: "A", location: "Pune", description: "d" }));
    expect(created.status).toBe(201);
    const patched = await patchRoute(json({ status: "closed" }), { params: Promise.resolve({ id }) });
    expect(patched.status).toBe(200);
    expect(svc.updateOpening).toHaveBeenCalledWith(id, { status: "closed" }, { id: "u", role });
  });

  it("404 for a malformed id and 400 for service validation errors", async () => {
    state.user = { id: "u", role: "hr" };
    expect((await getRoute(new Request("http://x"), { params: Promise.resolve({ id: "nope" }) })).status).toBe(404);
    svc.createOpening.mockRejectedValue(new RecruitmentValidationError("title is required"));
    expect((await createRoute(json({}))).status).toBe(400);
  });
});

describe("public apply route", () => {
  const ctx = { params: Promise.resolve({ slug: "sre-1a2b3c" }) };
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(32, 1)]);
  const form = (over: Record<string, string | File> = {}) => {
    const f = new FormData();
    f.set("name", "Asha");
    f.set("email", "asha@example.com");
    f.set("resume", new File([new Uint8Array(pdf)], "cv.pdf", { type: "application/pdf" }));
    for (const [k, v] of Object.entries(over)) f.set(k, v);
    return f;
  };
  const req = (f: FormData, ip = "9.9.9.9") =>
    new Request("http://x/api/careers/sre-1a2b3c/apply", {
      method: "POST",
      body: f,
      headers: { "x-forwarded-for": ip },
    });

  it("works without any session and returns 201", async () => {
    apply.submitApplication.mockResolvedValue({ applicationId: "app-1" });
    const res = await applyRoute(req(form(), "1.1.1.1"), ctx);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ applicationId: "app-1" });
    expect(apply.submitApplication).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "sre-1a2b3c", name: "Asha", email: "asha@example.com" }),
    );
  });

  it("maps closed opening to 409 and bad uploads to 400", async () => {
    apply.submitApplication.mockRejectedValueOnce(new OpeningClosedError());
    expect((await applyRoute(req(form(), "2.2.2.2"), ctx)).status).toBe(409);
    apply.submitApplication.mockRejectedValueOnce(new UploadError("File type not allowed"));
    expect((await applyRoute(req(form(), "2.2.2.2"), ctx)).status).toBe(400);
  });

  it("requires a resume file", async () => {
    const f = form();
    f.delete("resume");
    expect((await applyRoute(req(f, "3.3.3.3"), ctx)).status).toBe(400);
  });

  it("rejects an oversized declared body with 413 before parsing", async () => {
    const res = await applyRoute(
      new Request("http://x/api/careers/s/apply", {
        method: "POST",
        body: "x",
        headers: { "content-length": String(7 * 1024 * 1024), "x-forwarded-for": "4.4.4.4" },
      }),
      ctx,
    );
    expect(res.status).toBe(413);
    expect(apply.submitApplication).not.toHaveBeenCalled();
  });

  it("rate limits to 5 per hour per IP (429 on the 6th), other IPs unaffected", async () => {
    apply.submitApplication.mockResolvedValue({ applicationId: "a" });
    for (let i = 0; i < 5; i++) expect((await applyRoute(req(form(), "5.5.5.5"), ctx)).status).toBe(201);
    expect((await applyRoute(req(form(), "5.5.5.5"), ctx)).status).toBe(429);
    expect((await applyRoute(req(form(), "6.6.6.6"), ctx)).status).toBe(201);
  });
});
