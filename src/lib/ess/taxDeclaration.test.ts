import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));
const uploads = vi.hoisted(() => ({
  readUpload: vi.fn(),
}));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("@/lib/recruitment/test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/uploads", () => uploads);

import { EssAccessError, EssNotFoundError, readOwnPayslipPdf } from "./payslips";
import {
  getTaxDeclarationForPayroll,
  toEngineTaxDeclaration,
  upsertTaxDeclaration,
} from "./taxDeclaration";

const EMP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const RUN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DECL_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  uploads.readUpload.mockReset();
});

describe("ESS payslip isolation", () => {
  it("employee A cannot fetch B’s payslip", async () => {
    dbState.results = [
      // resolve own employee for USER_A
      [{ id: EMP_A, employeeCode: "EMP-0001", userId: USER_A }],
      // payroll line for run belongs to EMP_B (A is not on this payslip)
      [{ employeeId: EMP_B, employeeCode: "EMP-0002", excluded: false }],
    ];

    await expect(
      readOwnPayslipPdf(RUN_ID, { id: USER_A, role: "employee" }, { employeeCode: "EMP-0002" }),
    ).rejects.toBeInstanceOf(EssAccessError);

    expect(uploads.readUpload).not.toHaveBeenCalled();
  });

  it("returns 404-class error when payslip PDF is missing for own code", async () => {
    dbState.results = [
      [{ id: EMP_A, employeeCode: "EMP-0001", userId: USER_A }],
      [{ id: RUN_ID, status: "locked", yearMonth: "2026-04" }],
      [{ employeeId: EMP_A, excluded: false }],
    ];
    uploads.readUpload.mockRejectedValue(new Error("missing"));

    await expect(
      readOwnPayslipPdf(RUN_ID, { id: USER_A, role: "employee" }),
    ).rejects.toBeInstanceOf(EssNotFoundError);
  });
});

describe("tax declaration", () => {
  it("persists and feeds engine input shape", async () => {
    const now = new Date("2026-06-15T00:00:00Z");
    dbState.results = [
      // upsert: resolve own employee
      [{ id: EMP_A, employeeCode: "EMP-0001", userId: USER_A }],
      // company FY start
      [{ financialYearStartMonth: 4 }],
      // existing row? none → insert returning
      [],
      [
        {
          id: DECL_ID,
          employeeId: EMP_A,
          financialYear: "2026-27",
          regime: "old",
          exemptions: "150000.00",
          createdAt: now,
          updatedAt: now,
        },
      ],
      // getTaxDeclarationForPayroll: company + select declaration
      [{ financialYearStartMonth: 4 }],
      [
        {
          id: DECL_ID,
          employeeId: EMP_A,
          financialYear: "2026-27",
          regime: "old",
          exemptions: "150000.00",
          createdAt: now,
          updatedAt: now,
        },
      ],
    ];

    const saved = await upsertTaxDeclaration(
      {
        regime: "old",
        exemptions: 150000,
      },
      { id: USER_A, role: "employee" },
      { financialYear: "2026-27" },
    );

    expect(saved.regime).toBe("old");
    expect(saved.exemptions).toBe(150000);
    expect(saved.financialYear).toBe("2026-27");
    expect(dbState.calls.some((c) => c.method === "insert" || c.method === "set")).toBe(true);

    const engineShape = toEngineTaxDeclaration(saved);
    expect(engineShape).toEqual({ regime: "old", exemptions: 150000 });

    const forPayroll = await getTaxDeclarationForPayroll(EMP_A, "2026-06");
    expect(forPayroll).toEqual({ regime: "old", exemptions: 150000 });
  });
});
