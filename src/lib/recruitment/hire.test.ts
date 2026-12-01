import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));
const emp = vi.hoisted(() => ({ createEmployee: vi.fn() }));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("./test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/employees/service", () => emp);

import { RecruitmentAccessError, RecruitmentValidationError } from "./openings";
import { hire } from "./hire";
import { ApplicationNotFoundError, InvalidStageTransitionError } from "./pipeline";

const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const hr = { id: "u1", role: "hr" as const };

const application = { id: APP, name: "Asha Rao", email: "asha@example.com", phone: "+91 98765 43210", stage: "offer" };
const offer = {
  designation: "SRE",
  department: "Engineering",
  employmentType: "full_time",
  joinDate: "2027-01-10",
  workState: "KA",
};
const employee = { id: EMP, employeeCode: "EMP-0001", firstName: "Asha", lastName: "Rao" };

const methods = () => dbState.calls.map((c) => c.method);
const inserted = () => dbState.calls.filter((c) => c.method === "values").map((c) => c.args[0] as unknown);
const updated = () => dbState.calls.filter((c) => c.method === "set").map((c) => c.args[0] as Record<string, unknown>);

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  emp.createEmployee.mockReset();
  emp.createEmployee.mockResolvedValue(employee);
});

describe("hire", () => {
  it("fails from any non-offer stage, creating nothing", async () => {
    for (const stage of ["applied", "screening", "interview", "hired", "rejected"]) {
      dbState.results = [[{ ...application, stage }]];
      await expect(hire(APP, hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
    }
    expect(emp.createEmployee).not.toHaveBeenCalled();
    expect(methods()).not.toContain("update");
  });

  it("fails for an unknown application", async () => {
    dbState.results = [[]];
    await expect(hire(APP, hr)).rejects.toBeInstanceOf(ApplicationNotFoundError);
  });

  it("creates the employee from application + offer, sets stage hired and seeds onboarding", async () => {
    dbState.results = [[application], [offer]];
    const out = await hire(APP, hr);
    expect(out).toEqual(employee);

    expect(emp.createEmployee).toHaveBeenCalledTimes(1);
    const [input, actor, client] = emp.createEmployee.mock.calls[0];
    expect(input).toEqual({
      firstName: "Asha",
      lastName: "Rao",
      workEmail: "asha@example.com",
      phone: "+91 98765 43210",
      designation: "SRE",
      department: "Engineering",
      employmentType: "full_time",
      joinDate: "2027-01-10",
      workState: "KA",
    });
    expect(actor).toBe(hr);
    expect(client).toBeDefined(); // runs inside hire's transaction

    expect(updated()[0]).toMatchObject({ stage: "hired", hiredEmployeeId: EMP });
    const tasks = inserted().find(Array.isArray) as { employeeId: string; title: string }[];
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t) => t.employeeId === EMP)).toBe(true);
  });

  it("locks the application row before reading its stage", async () => {
    dbState.results = [[application], [offer]];
    await hire(APP, hr);
    expect(methods().indexOf("for")).toBeGreaterThan(-1);
    expect(methods().indexOf("for")).toBeLessThan(methods().indexOf("update"));
  });

  it("falls back to the company's only work state when the offer has none", async () => {
    dbState.results = [[application], [{ ...offer, workState: null }], [{ workStates: ["MH"] }]];
    await hire(APP, hr);
    expect(emp.createEmployee.mock.calls[0][0]).toMatchObject({ workState: "MH" });
  });

  it("requires workState when offer has none and the company works in several states", async () => {
    dbState.results = [[application], [{ ...offer, workState: null }], [{ workStates: ["MH", "KA"] }]];
    await expect(hire(APP, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    expect(emp.createEmployee).not.toHaveBeenCalled();
  });

  it("lets hire input override joinDate and workState", async () => {
    dbState.results = [[application], [offer]];
    await hire(APP, hr, { joinDate: "2027-02-01", workState: "TN" });
    expect(emp.createEmployee.mock.calls[0][0]).toMatchObject({ joinDate: "2027-02-01", workState: "TN" });
  });

  it("validates overrides before touching the db", async () => {
    await expect(hire(APP, hr, { workState: "ZZ" as "KA" })).rejects.toBeInstanceOf(RecruitmentValidationError);
    await expect(hire(APP, hr, { joinDate: "tomorrow" })).rejects.toBeInstanceOf(RecruitmentValidationError);
    expect(dbState.calls).toHaveLength(0);
  });

  it("uses a placeholder last name for single-word names and splits longer ones", async () => {
    dbState.results = [[{ ...application, name: "Madonna" }], [offer]];
    await hire(APP, hr);
    expect(emp.createEmployee.mock.calls[0][0]).toMatchObject({ firstName: "Madonna", lastName: "-" });
    emp.createEmployee.mockClear();
    dbState.results = [[{ ...application, name: "Anna Maria  de Souza" }], [offer]];
    await hire(APP, hr);
    expect(emp.createEmployee.mock.calls[0][0]).toMatchObject({ firstName: "Anna", lastName: "Maria de Souza" });
  });

  it("fails if no offer record exists", async () => {
    dbState.results = [[application], []];
    await expect(hire(APP, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    expect(emp.createEmployee).not.toHaveBeenCalled();
  });

  it("does not mark hired if employee creation fails", async () => {
    dbState.results = [[application], [offer]];
    emp.createEmployee.mockRejectedValue(new Error("db down"));
    await expect(hire(APP, hr)).rejects.toThrow("db down");
    expect(methods()).not.toContain("update");
  });

  it.each(["manager", "employee"] as const)("denies %s", async (role) => {
    await expect(hire(APP, { id: "u", role })).rejects.toBeInstanceOf(RecruitmentAccessError);
    expect(dbState.calls).toHaveLength(0);
  });
});
