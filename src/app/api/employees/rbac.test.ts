import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: null as null | { id: string; role: string } }));
const svc = vi.hoisted(() => ({
  listEmployees: vi.fn(),
  createEmployee: vi.fn(),
  getEmployeeForActor: vi.fn(),
  getEmployeeFull: vi.fn(),
  updateEmployee: vi.fn(),
  getSalaryStructures: vi.fn(),
  setSalaryStructure: vi.fn(),
  listDocuments: vi.fn(),
  addDocument: vi.fn(),
  getDocumentFile: vi.fn(),
  employeeExists: vi.fn(),
}));
const vault = vi.hoisted(() => ({ readVault: vi.fn(), writeVault: vi.fn() }));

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
vi.mock("@/lib/employees/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/employees/service")>()),
  ...svc,
}));
vi.mock("@/lib/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault")>()),
  ...vault,
}));
vi.mock("@/lib/db/client", async () => ({ getDb: () => ({}), schema: await import("@/lib/db/schema") }));

import { GET as getEmployee, PATCH as patchEmployee } from "./[id]/route";
import { GET as getDocs, POST as postDoc } from "./[id]/documents/route";
import { GET as getSalary, POST as postSalary } from "./[id]/salary/route";
import { GET as getVault, PUT as putVault } from "./[id]/vault/route";
import { GET as listRoute, POST as createRoute } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ID }) };
const url = (p: string) => `http://x/api/employees${p}`;
const json = (body: unknown, method = "POST") =>
  new Request(url(""), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const FORBIDDEN_KEYS = /vault|salary|ctc|bank|pan|aadhaar|uan|ifsc|nominee/i;

describe("employee API RBAC", () => {
  beforeEach(() => {
    state.user = null;
    for (const m of [...Object.values(svc), ...Object.values(vault)]) m.mockReset();
  });

  describe("signed out", () => {
    it("401 on every route", async () => {
      const responses = await Promise.all([
        listRoute(new Request(url(""))),
        createRoute(json({})),
        getEmployee(new Request(url(`/${ID}`)), ctx),
        getVault(new Request(url(`/${ID}/vault`)), ctx),
        getSalary(new Request(url(`/${ID}/salary`)), ctx),
        getDocs(new Request(url(`/${ID}/documents`)), ctx),
      ]);
      expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
    });
  });

  describe.each(["manager", "employee"])("%s", (role) => {
    beforeEach(() => {
      state.user = { id: "u-1", role };
    });

    it("vault GET/PUT → 403 and vault is never touched", async () => {
      expect((await getVault(new Request(url(`/${ID}/vault`)), ctx)).status).toBe(403);
      expect((await putVault(json({ pan: "ABCDE1234F" }, "PUT"), ctx)).status).toBe(403);
      expect(vault.readVault).not.toHaveBeenCalled();
      expect(vault.writeVault).not.toHaveBeenCalled();
    });

    it("salary GET/POST → 403 and salary is never touched", async () => {
      expect((await getSalary(new Request(url(`/${ID}/salary`)), ctx)).status).toBe(403);
      expect((await postSalary(json({}), ctx)).status).toBe(403);
      expect(svc.getSalaryStructures).not.toHaveBeenCalled();
      expect(svc.setSalaryStructure).not.toHaveBeenCalled();
    });

    it("documents GET/POST → 403", async () => {
      expect((await getDocs(new Request(url(`/${ID}/documents`)), ctx)).status).toBe(403);
      expect((await postDoc(new Request(url(`/${ID}/documents`), { method: "POST" }), ctx)).status).toBe(403);
      expect(svc.listDocuments).not.toHaveBeenCalled();
      expect(svc.addDocument).not.toHaveBeenCalled();
    });

    it("?full=1 → 403 and the full DTO is never built", async () => {
      expect((await getEmployee(new Request(url(`/${ID}?full=1`)), ctx)).status).toBe(403);
      expect(svc.getEmployeeFull).not.toHaveBeenCalled();
    });

    it("cannot create or edit employees", async () => {
      expect((await createRoute(json({}))).status).toBe(403);
      expect((await patchEmployee(json({}, "PATCH"), ctx)).status).toBe(403);
      expect(svc.createEmployee).not.toHaveBeenCalled();
      expect(svc.updateEmployee).not.toHaveBeenCalled();
    });
  });

  it("manager GET detail returns the public DTO only (no vault/salary/bank/PAN keys)", async () => {
    state.user = { id: "u-1", role: "manager" };
    svc.getEmployeeForActor.mockResolvedValue({
      id: ID,
      firstName: "Asha",
      lastName: "Rao",
      workState: "KA",
      joinDate: "2026-04-01",
    });
    const res = await getEmployee(new Request(url(`/${ID}`)), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(Object.keys(body.employee))).not.toMatch(FORBIDDEN_KEYS);
    expect(svc.getEmployeeFull).not.toHaveBeenCalled();
  });

  it("manager detail for someone outside their team → 404 (no existence leak)", async () => {
    state.user = { id: "u-1", role: "manager" };
    svc.getEmployeeForActor.mockResolvedValue(null);
    expect((await getEmployee(new Request(url(`/${ID}`)), ctx)).status).toBe(404);
  });

  it.each(["owner", "hr"])("%s can read vault and salary and request ?full=1", async (role) => {
    state.user = { id: "u-2", role };
    vault.readVault.mockResolvedValue({ pan: "ABCDE1234F" });
    svc.getSalaryStructures.mockResolvedValue([]);
    svc.getEmployeeFull.mockResolvedValue({ id: ID, vault: {}, salary: [] });
    expect((await getVault(new Request(url(`/${ID}/vault`)), ctx)).status).toBe(200);
    expect(vault.readVault).toHaveBeenCalledWith(ID, "u-2");
    expect((await getSalary(new Request(url(`/${ID}/salary`)), ctx)).status).toBe(200);
    expect((await getEmployee(new Request(url(`/${ID}?full=1`)), ctx)).status).toBe(200);
  });

  it("vault PUT validates formats and writes for hr", async () => {
    state.user = { id: "u-2", role: "hr" };
    svc.employeeExists.mockResolvedValue(true);
    expect((await putVault(json({ pan: "bad" }, "PUT"), ctx)).status).toBe(400);
    expect(vault.writeVault).not.toHaveBeenCalled();
    const ok = await putVault(json({ pan: "ABCDE1234F", aadhaar: "123456789012" }, "PUT"), ctx);
    expect(ok.status).toBe(200);
    expect(vault.writeVault).toHaveBeenCalledWith(ID, "u-2", { pan: "ABCDE1234F", aadhaar: "123456789012" });
    expect(JSON.stringify(await ok.json())).not.toContain("ABCDE1234F"); // never echoes secrets
  });

  it("non-uuid id → 404", async () => {
    state.user = { id: "u-2", role: "hr" };
    const bad = { params: Promise.resolve({ id: "nope" }) };
    expect((await getEmployee(new Request(url("/nope")), bad)).status).toBe(404);
  });

  describe("document upload size limits (hr)", () => {
    const upload = (body: BodyInit, headers: Record<string, string> = {}) =>
      new Request(url(`/${ID}/documents`), { method: "POST", body, headers, duplex: "half" } as RequestInit);

    beforeEach(() => {
      state.user = { id: "u-2", role: "hr" };
    });

    it("413 for an oversized Content-Length before any parsing or service call", async () => {
      const res = await postDoc(upload("x", { "content-length": String(50 * 1_048_576) }), ctx);
      expect(res.status).toBe(413);
      expect(svc.addDocument).not.toHaveBeenCalled();
    });

    it("413 for an oversized streamed body with no Content-Length", async () => {
      const chunk = new Uint8Array(1_048_576);
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(ctrl) {
          if (sent++ >= 20) return ctrl.close();
          ctrl.enqueue(chunk);
        },
      });
      const res = await postDoc(upload(body, { "content-type": "multipart/form-data; boundary=x" }), ctx);
      expect(res.status).toBe(413);
      expect(svc.addDocument).not.toHaveBeenCalled();
    });

    it("413 when Content-Length understates the real body", async () => {
      const big = new Uint8Array(8 * 1_048_576);
      const res = await postDoc(upload(big, { "content-length": "10", "content-type": "multipart/form-data; boundary=x" }), ctx);
      expect(res.status).toBe(413);
      expect(svc.addDocument).not.toHaveBeenCalled();
    });

    it("accepts a small multipart upload", async () => {
      svc.addDocument.mockResolvedValue({ id: "d1" });
      const fd = new FormData();
      fd.set("kind", "other");
      fd.set("file", new File([Buffer.from("%PDF-1.4 hi")], "a.pdf", { type: "application/pdf" }));
      const r = new Request(url(`/${ID}/documents`), { method: "POST", body: fd });
      const res = await postDoc(r, ctx);
      expect(res.status).toBe(201);
      expect(svc.addDocument).toHaveBeenCalledTimes(1);
    });
  });
});
