import { beforeEach, describe, expect, it, vi } from "vitest";

const generateExportsMock = vi.hoisted(() =>
  vi.fn(async (_runId: string) => {}),
);
const payableDaysMock = vi.hoisted(() =>
  vi.fn(async () => ({ days: 15, gaps: [] as string[] })),
);
const computePayslipMock = vi.hoisted(() =>
  vi.fn(() => ({
    lines: [{ code: "BASIC", amount: 5000, kind: "earning" as const }],
    netPay: 5000,
    tds: 0,
    blockers: [] as string[],
    ruleSnapshots: {},
  })),
);
const loadRulesMock = vi.hoisted(() =>
  vi.fn(() => ({
    pf: {},
    esi: {},
    blockers: [] as string[],
    snapshots: {},
  })),
);
const decryptFieldMock = vi.hoisted(() => vi.fn((v: string) => v));

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("@/lib/hire/test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock("@/lib/pay/exports", () => ({ generateExports: generateExportsMock }));
vi.mock("@/lib/time/attendance/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/time/attendance/service")>()),
  payableDays: payableDaysMock,
  getMonthStatus: vi.fn(async (yearMonth: string) => ({
    yearMonth,
    frozenAt: new Date("2026-07-01T00:00:00Z"),
    frozenBy: "hr",
  })),
}));
vi.mock("@india-hr/payroll-engine", () => ({
  computePayslip: computePayslipMock,
  loadRules: loadRulesMock,
}));
vi.mock("@/lib/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault")>()),
  decryptField: decryptFieldMock,
}));

import {
  calculate,
  createAdjustment,
  createDraft,
  lock,
  PayrollConflictError,
  PayrollLockedError,
  PayrollValidationError,
} from "./runService";

const HR = { id: "11111111-1111-4111-8111-111111111111", role: "hr" as const };
const OWNER = { id: "22222222-2222-4222-8222-222222222222", role: "owner" as const };
const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EMP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LINE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function draftRun(overrides: Record<string, unknown> = {}) {
  return {
    id: RUN,
    yearMonth: "2026-06",
    status: "draft",
    kind: "monthly",
    targetEmployeeId: null,
    ffInputs: null,
    sourceRunId: null,
    lockedAt: null,
    lockedBy: null,
    createdBy: HR.id,
    createdAt: new Date("2026-06-01T00:00:00Z"),
    updatedAt: new Date("2026-06-01T00:00:00Z"),
    ...overrides,
  };
}

function lockedRun(overrides: Record<string, unknown> = {}) {
  return draftRun({
    status: "locked",
    lockedAt: new Date("2026-07-02T00:00:00Z"),
    lockedBy: HR.id,
    ...overrides,
  });
}

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  generateExportsMock.mockReset();
  generateExportsMock.mockImplementation(async (runId: string) => {
    dbState.calls.push({ method: "generateExports", args: [runId] });
  });
  payableDaysMock.mockClear();
  computePayslipMock.mockClear();
  loadRulesMock.mockClear();
});

describe("createDraft — one open draft per month", () => {
  it("rejects a second draft for the same calendar month", async () => {
    dbState.results = [
      [draftRun()], // existing open draft lookup
    ];
    await expect(createDraft("2026-06", HR)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PayrollConflictError && /open draft|already exists/i.test(String(err)),
    );
    expect(dbState.calls.filter((c) => c.method === "insert")).toHaveLength(0);
  });
});

describe("lock — Review Focus", () => {
  it("excludes a missing-PAN employee on lock with a reason", async () => {
    const line = {
      id: LINE,
      runId: RUN,
      employeeId: EMP,
      payableDays: "15.00",
      netPay: "5000.00",
      linesJson: [{ code: "BASIC", amount: 5000, kind: "earning" }],
      ruleSnapshots: {},
      blockers: ["missing PAN"],
      excluded: false,
      exclusionReason: null,
    };
    dbState.results = [
      [draftRun()], // load run
      [{ rulesVerifiedAt: new Date("2026-01-01T00:00:00Z") }], // company CA gate
      [line], // lines for run
      [], // update excluded line
      [], // update run → locked
      [lockedRun()], // reload run
      [{ ...line, excluded: true, exclusionReason: "missing PAN", netPay: "0.00" }], // reload lines
    ];

    const out = await lock(RUN, HR);
    expect(out.status).toBe("locked");
    const excluded = out.lines?.find((l) => l.employeeId === EMP);
    expect(excluded?.excluded).toBe(true);
    expect(excluded?.exclusionReason).toMatch(/missing PAN/i);
    expect(generateExportsMock).toHaveBeenCalledWith(RUN, { actorId: HR.id });
    const txEnd = dbState.calls.findIndex(
      (c) => c.method === "transaction" && c.args[0] === "end",
    );
    const exportIdx = dbState.calls.findIndex((c) => c.method === "generateExports");
    expect(txEnd).toBeGreaterThanOrEqual(0);
    expect(exportIdx).toBeGreaterThan(txEnd);
  });

  it("blocks lock when any line has unverified rule blockers", async () => {
    dbState.results = [
      [draftRun()],
      [{ rulesVerifiedAt: new Date("2026-01-01T00:00:00Z") }],
      [
        {
          id: LINE,
          runId: RUN,
          employeeId: EMP,
          payableDays: "30.00",
          netPay: "10000.00",
          linesJson: [],
          ruleSnapshots: {},
          blockers: ["unverified rules for KA"],
          excluded: false,
          exclusionReason: null,
        },
      ],
    ];

    await expect(lock(RUN, HR)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof PayrollValidationError && /unverified rules for KA/.test(String(err)),
    );
    expect(generateExportsMock).not.toHaveBeenCalled();
  });

  it("blocks lock when company rulesVerifiedAt is null", async () => {
    dbState.results = [
      [draftRun()],
      [{ rulesVerifiedAt: null }],
    ];
    await expect(lock(RUN, OWNER)).rejects.toThrow(/rules.*verif|CA/i);
    expect(generateExportsMock).not.toHaveBeenCalled();
  });
});

describe("locked run immutability", () => {
  it("throws when calculating (mutating) a locked run", async () => {
    dbState.results = [[lockedRun()]];
    await expect(calculate(RUN, HR)).rejects.toBeInstanceOf(PayrollLockedError);
  });
});

describe("calculate — transactional line replace", () => {
  it("replaces lines inside a DB transaction", async () => {
    dbState.results = [
      [draftRun()], // loadRun
      [{ financialYearStartMonth: 4 }], // company FY
      [], // employees
      [], // structures
      [], // components
      [], // delete inside tx
      [], // update run inside tx
      [draftRun()], // getRunWithLines loadRun
      [], // lines
    ];
    const out = await calculate(RUN, HR);
    expect(out.id).toBe(RUN);
    expect(dbState.calls.some((c) => c.method === "transaction" && c.args[0] === "start")).toBe(
      true,
    );
    const start = dbState.calls.findIndex(
      (c) => c.method === "transaction" && c.args[0] === "start",
    );
    const end = dbState.calls.findIndex((c) => c.method === "transaction" && c.args[0] === "end");
    const del = dbState.calls.findIndex((c) => c.method === "delete");
    expect(del).toBeGreaterThan(start);
    expect(del).toBeLessThan(end);
  });
});

describe("createAdjustment", () => {
  it("creates a new draft linked to the locked source without mutating it", async () => {
    const source = lockedRun({ id: RUN });
    const adj = draftRun({
      id: RUN2,
      sourceRunId: RUN,
      status: "draft",
      kind: "adjustment",
    });
    dbState.results = [
      [source], // load source
      [], // no open adjustment draft for month
      [adj], // insert returning
    ];

    const out = await createAdjustment(RUN, HR);
    expect(out.id).toBe(RUN2);
    expect(out.status).toBe("draft");
    expect(out.kind).toBe("adjustment");
    expect(out.sourceRunId).toBe(RUN);
    expect(out.yearMonth).toBe("2026-06");

    const inserts = dbState.calls.filter((c) => c.method === "insert");
    expect(inserts.length).toBeGreaterThanOrEqual(1);
    // source was never updated
    const updates = dbState.calls.filter((c) => c.method === "update");
    expect(updates).toHaveLength(0);
  });
});
