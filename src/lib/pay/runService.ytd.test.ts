import { beforeEach, describe, expect, it, vi } from "vitest";

const generateExportsMock = vi.hoisted(() => vi.fn(async (_runId: string) => {}));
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
const computeFullAndFinalMock = vi.hoisted(() =>
  vi.fn(() => ({
    lines: [
      { code: "BASIC", amount: 5000, kind: "earning" as const },
      { code: "NOTICE_PAY", amount: 1000, kind: "earning" as const },
    ],
    netPay: 6000,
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
  computeFullAndFinal: computeFullAndFinalMock,
  loadRules: loadRulesMock,
}));
vi.mock("@/lib/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault")>()),
  decryptField: decryptFieldMock,
}));
vi.mock("@/lib/ess/taxDeclaration", () => ({
  getTaxDeclarationForPayroll: vi.fn(async () => undefined),
}));

import {
  calculate,
  createDraft,
  createFullAndFinalDraft,
  sumYtdTds,
} from "./runService";

const HR = { id: "11111111-1111-4111-8111-111111111111", role: "hr" as const };
const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_FF = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EMP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STRUCT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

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

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  generateExportsMock.mockReset();
  payableDaysMock.mockClear();
  computePayslipMock.mockClear();
  computeFullAndFinalMock.mockClear();
  loadRulesMock.mockClear();
});

describe("sumYtdTds", () => {
  it("sumYtdTds ignores drafts and sums locked prior months", async () => {
    // SQL filters to locked FY months strictly before yearMonth; mock returns
    // the locked April TDS row only (draft May is never selected).
    dbState.results = [
      [
        {
          linesJson: [{ code: "TDS", amount: 100, kind: "deduction" }],
          excluded: false,
        },
      ],
    ];
    await expect(sumYtdTds(EMP, "2026-06", 4)).resolves.toBe(100);
  });

  it("skips excluded lines and non-TDS amounts", async () => {
    dbState.results = [
      [
        {
          linesJson: [
            { code: "TDS", amount: 50, kind: "deduction" },
            { code: "BASIC", amount: 9999, kind: "earning" },
          ],
          excluded: false,
        },
        {
          linesJson: [{ code: "TDS", amount: 999, kind: "deduction" }],
          excluded: true,
        },
      ],
    ];
    await expect(sumYtdTds(EMP, "2026-06", 4)).resolves.toBe(50);
  });

  it("returns 0 when yearMonth is the first month of the FY", async () => {
    await expect(sumYtdTds(EMP, "2026-04", 4)).resolves.toBe(0);
    expect(dbState.calls.filter((c) => c.method === "select")).toHaveLength(0);
  });
});

describe("createFullAndFinalDraft", () => {
  it("allows F&F draft alongside monthly draft for same month", async () => {
    dbState.results = [
      [draftRun()], // monthly draft already exists — createDraft would conflict
    ];
    await expect(createDraft("2026-06", HR)).rejects.toThrow(/open draft|already exists/i);

    const ff = draftRun({
      id: RUN_FF,
      kind: "full_and_final",
      targetEmployeeId: EMP,
      ffInputs: { noticePay: 1000 },
    });
    dbState.results = [
      [{ id: EMP }], // employee exists
      [], // no existing F&F draft for month
      [ff], // insert returning
    ];
    const created = await createFullAndFinalDraft(HR, {
      yearMonth: "2026-06",
      employeeId: EMP,
      noticePay: 1000,
    });
    expect(created.kind).toBe("full_and_final");
    expect(created.targetEmployeeId).toBe(EMP);
    expect(created.ffInputs).toEqual({ noticePay: 1000 });

    const inserts = dbState.calls.filter((c) => c.method === "insert");
    expect(inserts.length).toBeGreaterThanOrEqual(1);
  });

  it("rejects a second F&F draft for the same month", async () => {
    dbState.results = [
      [{ id: EMP }], // employee exists
      [
        draftRun({
          id: RUN_FF,
          kind: "full_and_final",
          targetEmployeeId: EMP,
        }),
      ],
    ];
    await expect(
      createFullAndFinalDraft(HR, { yearMonth: "2026-06", employeeId: EMP }),
    ).rejects.toThrow(/open draft|already exists|full.?and.?final/i);
  });
});

describe("calculate — YTD TDS wiring", () => {
  it("passes summed ytdTds into computePayslip", async () => {
    const emp = {
      id: EMP,
      employeeCode: "E001",
      firstName: "A",
      lastName: "B",
      workState: "KA",
      joinDate: "2025-01-01",
      exitDate: null,
    };
    const structure = {
      id: STRUCT,
      employeeId: EMP,
      effectiveFrom: "2025-01-01",
      effectiveTo: null,
    };
    const component = {
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      structureId: STRUCT,
      code: "BASIC",
      amount: "10000",
      kind: "earning" as const,
    };

    dbState.results = [
      [draftRun()], // loadRun
      [{ financialYearStartMonth: 4 }], // company FY
      [emp], // employees
      [structure], // structures
      [component], // components
      [{ panEnc: "ABCDE1234F" }], // vault pan
      [
        {
          linesJson: [{ code: "TDS", amount: 250, kind: "deduction" }],
          excluded: false,
        },
      ], // sumYtdTds
      [], // delete lines
      [], // insert line
      [], // update run
      [draftRun()], // reload run
      [], // reload lines
    ];

    await calculate(RUN, HR);

    expect(computePayslipMock).toHaveBeenCalled();
    const input = (computePayslipMock.mock.calls as unknown as [{ ytdTds: number }][])[0]![0]!;
    expect(input.ytdTds).toBe(250);
    expect(computeFullAndFinalMock).not.toHaveBeenCalled();
  });
});

describe("calculate — full-and-final branch", () => {
  it("uses computeFullAndFinal for the target employee only", async () => {
    const emp = {
      id: EMP,
      employeeCode: "E001",
      firstName: "A",
      lastName: "B",
      workState: "KA",
      joinDate: "2020-01-01",
      exitDate: "2026-06-15",
    };
    const structure = {
      id: STRUCT,
      employeeId: EMP,
      effectiveFrom: "2020-01-01",
      effectiveTo: null,
    };
    const component = {
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      structureId: STRUCT,
      code: "BASIC",
      amount: "10000",
      kind: "earning" as const,
    };
    const ffRun = draftRun({
      id: RUN_FF,
      kind: "full_and_final",
      targetEmployeeId: EMP,
      ffInputs: { noticePay: 1000, leaveEncashment: 500 },
    });

    dbState.results = [
      [ffRun], // loadRun
      [{ financialYearStartMonth: 4 }], // company
      [emp], // employees (F&F filters to target)
      [structure],
      [component],
      [{ panEnc: "ABCDE1234F" }],
      [], // sumYtdTds → empty prior
      [], // delete
      [], // insert line
      [], // update
      [ffRun],
      [],
    ];

    await calculate(RUN_FF, HR);

    expect(computeFullAndFinalMock).toHaveBeenCalled();
    const input = (
      computeFullAndFinalMock.mock.calls as unknown as [
        { noticePay?: number; leaveEncashment?: number; ytdTds: number },
      ][]
    )[0]![0]!;
    expect(input.noticePay).toBe(1000);
    expect(input.leaveEncashment).toBe(500);
    expect(computePayslipMock).not.toHaveBeenCalled();
  });
});
