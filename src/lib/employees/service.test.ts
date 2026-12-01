import { beforeEach, describe, expect, it, vi } from "vitest";

const writeAuditMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
const readVaultMock = vi.hoisted(() => vi.fn());

// Scripted fake db: every query chain (select/from/where/insert/values/...) is
// thenable and resolves to the next queued result. Calls are recorded so tests
// can assert on projections and inserted values. An Error result rejects.
const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
  transactions: 0,
}));

vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit")>()),
  writeAudit: writeAuditMock,
}));
vi.mock("@/lib/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault")>()),
  readVault: readVaultMock,
}));
vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const makeChain = (): unknown =>
    new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") {
          const r = dbState.results.length ? dbState.results.shift() : [];
          return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
            r instanceof Error ? Promise.reject(r).then(res, rej) : Promise.resolve(r).then(res, rej);
        }
        return (...args: unknown[]) => {
          dbState.calls.push({ method: String(prop), args });
          return makeChain();
        };
      },
    });
  const client = {
    select: (...a: unknown[]) => {
      dbState.calls.push({ method: "select", args: a });
      return makeChain();
    },
    insert: (...a: unknown[]) => {
      dbState.calls.push({ method: "insert", args: a });
      return makeChain();
    },
    update: (...a: unknown[]) => {
      dbState.calls.push({ method: "update", args: a });
      return makeChain();
    },
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
      dbState.transactions++;
      return cb(client);
    },
  };
  return { getDb: () => client, schema };
});

import { VaultNotFoundError } from "@/lib/vault";
import {
  createEmployee as createEmployeeTyped,
  EmployeeAccessError,
  EmployeeValidationError,
  getEmployeeFull,
  getEmployeePublic,
  setSalaryStructure as setSalaryTyped,
  type Actor,
  type CreateEmployeeInput,
  type SalaryStructureInput,
} from "./service";

const hr: Actor = { id: "22222222-2222-4222-8222-222222222222", role: "hr" };
const owner: Actor = { id: "33333333-3333-4333-8333-333333333333", role: "owner" };
const manager: Actor = { id: "44444444-4444-4444-8444-444444444444", role: "manager" };
const empId = "11111111-1111-4111-8111-111111111111";

const valid = { firstName: "Asha", lastName: "Rao", joinDate: "2026-04-01", workState: "KA" };
const row = { id: empId, employeeCode: "EMP-0001", ...valid, exitDate: null, managerId: null };

// Inputs are validated at runtime, so tests deliberately pass malformed data.
const create = (i: unknown, a: Actor) => createEmployeeTyped(i as CreateEmployeeInput, a);
const setSalary = (id: string, i: unknown, a: Actor) => setSalaryTyped(id, i as SalaryStructureInput, a);

const inserted = () => dbState.calls.filter((c) => c.method === "values").map((c) => c.args[0]);

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  dbState.transactions = 0;
  writeAuditMock.mockClear();
  readVaultMock.mockReset();
});

describe("createEmployee", () => {
  it("requires joinDate", async () => {
    const { joinDate: _j, ...rest } = valid;
    await expect(create(rest as never, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
    expect(dbState.calls).toHaveLength(0);
  });

  it("requires workState", async () => {
    const { workState: _w, ...rest } = valid;
    await expect(create(rest as never, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
    expect(dbState.calls).toHaveLength(0);
  });

  it.each([["XX"], ["karnataka"], [""]])("rejects workState %j that is not an Indian state code", async (ws) => {
    await expect(create({ ...valid, workState: ws }, hr)).rejects.toBeInstanceOf(
      EmployeeValidationError,
    );
  });

  it.each([["2026-02-30"], ["01-04-2026"], ["not a date"]])("rejects joinDate %j", async (d) => {
    await expect(create({ ...valid, joinDate: d }, hr)).rejects.toBeInstanceOf(
      EmployeeValidationError,
    );
  });

  it("rejects exitDate before joinDate", async () => {
    await expect(
      create({ ...valid, exitDate: "2026-03-31" }, hr),
    ).rejects.toBeInstanceOf(EmployeeValidationError);
  });

  it.each(["manager", "employee"] as const)("denies %s", async (role) => {
    await expect(create(valid, { id: manager.id, role })).rejects.toBeInstanceOf(
      EmployeeAccessError,
    );
    expect(dbState.calls).toHaveLength(0);
  });

  it("creates the employee and audits in the same transaction", async () => {
    dbState.results = [[row]];
    const emp = await create({ ...valid, employmentType: "contract" }, owner);
    expect(emp).toEqual(row);
    expect(dbState.transactions).toBe(1);
    expect(inserted()[0]).toMatchObject({
      joinDate: "2026-04-01",
      workState: "KA",
      employmentType: "contract",
    });
    expect(writeAuditMock).toHaveBeenCalledTimes(1);
    const [input, client] = writeAuditMock.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(input).toMatchObject({ actorId: owner.id, action: "employee:create", entityId: empId });
    expect(client).toBeDefined(); // tx handle passed so audit commits/rolls back with the insert
  });

  it("rejects an unknown manager", async () => {
    dbState.results = [[]]; // manager lookup finds nothing
    await expect(
      create({ ...valid, managerId: "55555555-5555-4555-8555-555555555555" }, hr),
    ).rejects.toBeInstanceOf(EmployeeValidationError);
    expect(inserted()).toHaveLength(0);
  });

  it("does not audit when the insert fails", async () => {
    dbState.results = [new Error("insert failed")];
    await expect(create(valid, hr)).rejects.toThrow("insert failed");
    expect(writeAuditMock).not.toHaveBeenCalled();
  });
});

describe("getEmployeePublic", () => {
  it("projects only whitelisted columns: no vault, salary, or statutory ids", async () => {
    dbState.results = [[row]];
    const emp = await getEmployeePublic(empId);
    expect(emp).toEqual(row);
    const projection = dbState.calls.find((c) => c.method === "select")!.args[0] as Record<string, unknown>;
    expect(Object.keys(projection)).toEqual(
      expect.arrayContaining(["id", "firstName", "lastName", "joinDate", "workState", "managerId"]),
    );
    const bad = /aadhaar|pan|uan|bank|ifsc|nominee|salary|ctc|vault|passwordHash/i;
    for (const k of Object.keys(projection)) expect(k).not.toMatch(bad);
  });

  it("returns null when not found", async () => {
    dbState.results = [[]];
    expect(await getEmployeePublic(empId)).toBeNull();
  });
});

describe("getEmployeeFull", () => {
  it.each(["manager", "employee"] as const)("never returns the full DTO to %s", async (role) => {
    await expect(getEmployeeFull(empId, { id: manager.id, role })).rejects.toBeInstanceOf(
      EmployeeAccessError,
    );
    expect(readVaultMock).not.toHaveBeenCalled();
    expect(dbState.calls).toHaveLength(0); // denied before any query, incl. salary
  });

  it("returns public + vault + salary for hr", async () => {
    const vault = { aadhaar: "123456789012", pan: "ABCDE1234F", uan: null, bankAccount: null, ifsc: null, nominee: null };
    readVaultMock.mockResolvedValue(vault);
    const structure = { id: "s1", employeeId: empId, effectiveFrom: "2026-04-01", effectiveTo: null };
    const comp = { id: "c1", structureId: "s1", code: "BASIC", amount: "50000.00", kind: "earning", taxable: true, partOfCtc: true, effectiveFrom: "2026-04-01", effectiveTo: null };
    dbState.results = [[row], [structure], [comp]];
    const full = await getEmployeeFull(empId, hr);
    expect(full).toMatchObject({ id: empId, vault, salary: [{ id: "s1", components: [{ code: "BASIC" }] }] });
    expect(readVaultMock).toHaveBeenCalledWith(empId, hr.id);
  });

  it("tolerates an employee with no vault yet", async () => {
    readVaultMock.mockRejectedValue(new VaultNotFoundError());
    dbState.results = [[row], []];
    const full = await getEmployeeFull(empId, owner);
    expect(full.vault).toBeNull();
    expect(full.salary).toEqual([]);
  });
});

describe("setSalaryStructure", () => {
  const input = {
    effectiveFrom: "2026-05-01",
    components: [
      { code: "BASIC", amount: 50000, kind: "earning", taxable: true, partOfCtc: true },
      { code: "PF_EMP", amount: "1800.00", kind: "deduction", taxable: false, partOfCtc: false },
    ],
  };

  it("denies managers before touching the db", async () => {
    await expect(setSalary(empId, input, manager)).rejects.toBeInstanceOf(EmployeeAccessError);
    expect(dbState.calls).toHaveLength(0);
  });

  it("rejects duplicate component codes and negative amounts", async () => {
    const dup = { ...input, components: [input.components[0], input.components[0]] };
    await expect(setSalary(empId, dup, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
    const neg = { ...input, components: [{ ...input.components[0], amount: -1 }] };
    await expect(setSalary(empId, neg, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
  });

  it("rejects an empty component list", async () => {
    await expect(
      setSalary(empId, { ...input, components: [] }, hr),
    ).rejects.toBeInstanceOf(EmployeeValidationError);
  });

  it("rejects effectiveFrom before the join date", async () => {
    dbState.results = [[{ joinDate: "2026-06-01" }]];
    await expect(setSalary(empId, input, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
  });

  it("rejects a structure that does not start after the latest existing one", async () => {
    dbState.results = [[{ joinDate: "2026-04-01" }], [{ id: "s0", effectiveFrom: "2026-05-01" }]];
    await expect(setSalary(empId, input, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
  });

  it("rejects a component that starts before the structure's effective window", async () => {
    dbState.results = [[{ joinDate: "2026-04-01" }]];
    const early = { ...input, components: [{ ...input.components[0], effectiveFrom: "2026-04-30" }] };
    await expect(setSalary(empId, early, hr)).rejects.toThrow(/before the structure's effective window/);
    expect(inserted()).toHaveLength(0);
  });

  it("rejects a component that starts before the join date", async () => {
    // structure starts after join, component dated before join
    dbState.results = [[{ joinDate: "2026-05-15" }]];
    const early = { effectiveFrom: "2026-05-15", components: [{ ...input.components[0], effectiveFrom: "2026-05-01" }] };
    await expect(setSalary(empId, early, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
  });

  it("rejects a component whose effectiveTo precedes its effectiveFrom", async () => {
    const bad = { ...input, components: [{ ...input.components[0], effectiveFrom: "2026-06-01", effectiveTo: "2026-05-31" }] };
    await expect(setSalary(empId, bad, hr)).rejects.toThrow(/effectiveTo cannot be before effectiveFrom/);
  });

  it("accepts components dated inside the window", async () => {
    dbState.results = [
      [{ joinDate: "2026-04-01" }],
      [], // no previous structure
      [{ id: "s1", employeeId: empId, effectiveFrom: "2026-05-01", effectiveTo: null }],
      [],
    ];
    const ok = { ...input, components: [{ ...input.components[0], effectiveFrom: "2026-06-01", effectiveTo: "2026-12-31" }] };
    await expect(setSalary(empId, ok, hr)).resolves.toMatchObject({ id: "s1" });
  });

  it("rejects a revision that would leave a previous component starting after the close date", async () => {
    dbState.results = [
      [{ joinDate: "2026-04-01" }],
      [{ id: "s0", effectiveFrom: "2026-04-01" }],
      [{ lastStart: "2026-05-10" }],
    ];
    await expect(setSalary(empId, input, hr)).rejects.toBeInstanceOf(EmployeeValidationError);
    expect(dbState.calls.some((c) => c.method === "set")).toBe(false);
  });

  it("closes the previous structure the day before and audits in the transaction", async () => {
    dbState.results = [
      [{ joinDate: "2026-04-01" }],
      [{ id: "s0", effectiveFrom: "2026-04-01" }],
      [{ lastStart: "2026-04-01" }], // max component start of previous structure
      [], // close previous structure
      [], // clamp open-ended components
      [], // clamp components ending after the close date
      [{ id: "s1", employeeId: empId, effectiveFrom: "2026-05-01", effectiveTo: null }], // insert structure
      [], // insert components
    ];
    const out = await setSalary(empId, input, owner);
    expect(out.id).toBe("s1");
    expect(dbState.transactions).toBe(1);
    const sets = dbState.calls.filter((c) => c.method === "set").map((c) => c.args[0]);
    expect(sets).toEqual([
      { effectiveTo: "2026-04-30" }, // structure
      { effectiveTo: "2026-04-30" }, // open-ended components
      { effectiveTo: "2026-04-30" }, // components ending later
    ]);
    const comps = inserted().find(Array.isArray) as Record<string, unknown>[];
    expect(comps).toHaveLength(2);
    expect(comps[0]).toMatchObject({ structureId: "s1", code: "BASIC", amount: "50000.00", effectiveFrom: "2026-05-01", effectiveTo: null });
    expect(comps[1]).toMatchObject({ amount: "1800.00", kind: "deduction", partOfCtc: false });
    expect(writeAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: owner.id, action: "salary:write", entityType: "salary_structure" }),
      expect.anything(),
    );
  });
});
