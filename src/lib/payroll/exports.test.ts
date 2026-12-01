import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendMailMock = vi.hoisted(() => vi.fn(async () => {}));
const readVaultMock = vi.hoisted(() =>
  vi.fn(async () => ({
    aadhaar: null,
    pan: "ABCDE1234F",
    uan: "100234567890",
    bankAccount: "123456789012",
    ifsc: "HDFC0001234",
    nominee: null,
  })),
);

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
  /** Mutable line rows so regen can assert netPay is unchanged. */
  lines: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("@/lib/recruitment/test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/email", () => ({ sendMail: sendMailMock }));
vi.mock("@/lib/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault")>()),
  readVault: readVaultMock,
}));
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn(async () => {}), REDACTED: "[REDACTED]" }));

import { ExportDraftError, generateExports } from "./exports";

const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const HR = "11111111-1111-4111-8111-111111111111";
const LINE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

let uploadsDir: string;

function lockedRun(overrides: Record<string, unknown> = {}) {
  return {
    id: RUN,
    yearMonth: "2026-06",
    status: "locked",
    sourceRunId: null,
    lockedAt: new Date("2026-07-02T00:00:00Z"),
    lockedBy: HR,
    createdBy: HR,
    createdAt: new Date("2026-06-01T00:00:00Z"),
    updatedAt: new Date("2026-07-02T00:00:00Z"),
    ...overrides,
  };
}

function draftRun() {
  return lockedRun({ status: "draft", lockedAt: null, lockedBy: null });
}

function lineRow(overrides: Record<string, unknown> = {}) {
  return {
    id: LINE,
    runId: RUN,
    employeeId: EMP,
    payableDays: "30.00",
    netPay: "42500.50",
    linesJson: [
      { code: "BASIC", amount: 30000, kind: "earning" },
      { code: "HRA", amount: 15000, kind: "earning" },
      { code: "PF_EE", amount: 1800, kind: "deduction" },
      { code: "PF_ER", amount: 1800, kind: "employer" },
      { code: "ESI_EE", amount: 337.5, kind: "deduction" },
      { code: "ESI_ER", amount: 1462.5, kind: "employer" },
      { code: "PT", amount: 200, kind: "deduction" },
      { code: "TDS", amount: 161.5, kind: "deduction" },
    ],
    ruleSnapshots: {},
    blockers: [],
    excluded: false,
    exclusionReason: null,
    ...overrides,
  };
}

function employeeRow() {
  return {
    id: EMP,
    employeeCode: "EMP-0001",
    firstName: "Ada",
    lastName: "Lovelace",
    workEmail: "ada@example.com",
    workState: "KA",
    designation: "Engineer",
    joinDate: "2024-01-15",
    exitDate: null,
  };
}

function companyRow() {
  return {
    id: "company-1",
    legalName: "Acme India Pvt Ltd",
    pan: "AAACA1234A",
    tan: "BLRA12345A",
    pfRegistration: "KNBNG1234567000",
    esiRegistration: "12345678901234567",
    ptRegistration: "PT-KA-1",
    financialYearStartMonth: 4,
  };
}

/** Queue DB results for a successful generateExports call. */
function queueLockedExportReads() {
  dbState.lines = [lineRow()];
  dbState.results = [
    [lockedRun()], // load run
    [...dbState.lines], // load lines
    [employeeRow()], // employees for line ids
    [companyRow()], // company
  ];
}

beforeEach(async () => {
  uploadsDir = await mkdtemp(path.join(os.tmpdir(), "hr-exports-"));
  process.env.UPLOADS_DIR = uploadsDir;
  process.env.ENCRYPTION_KEY =
    process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  dbState.results = [];
  dbState.calls = [];
  dbState.lines = [];
  sendMailMock.mockReset();
  readVaultMock.mockClear();
});

afterEach(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
  delete process.env.UPLOADS_DIR;
});

describe("generateExports", () => {
  it("on a locked run creates expected export filenames", async () => {
    queueLockedExportReads();

    await generateExports(RUN);

    const dir = path.join(uploadsDir, "exports", RUN);
    const top = await readdir(dir);
    expect(top).toEqual(
      expect.arrayContaining([
        "bank.csv",
        "pf_ecr.txt",
        "esi.csv",
        "pt_statement.csv",
        "form24q.csv",
        "payslips",
        "form16",
      ]),
    );
    const payslips = await readdir(path.join(dir, "payslips"));
    expect(payslips).toContain("EMP-0001.pdf");
    const form16 = await readdir(path.join(dir, "form16"));
    expect(form16).toContain("EMP-0001.pdf");

    const bank = await readFile(path.join(dir, "bank.csv"), "utf8");
    const header = bank.trim().split("\n")[0];
    expect(header).toBe("beneficiary_name,account_number,ifsc,amount,narration");
    expect(bank).toContain("Ada Lovelace");
    expect(bank).toContain("123456789012");
    expect(bank).toContain("HDFC0001234");
    expect(bank).toContain("42500.50");

    expect(readVaultMock).toHaveBeenCalledWith(EMP, HR);
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "ada@example.com",
        subject: expect.stringMatching(/payslip ready/i),
      }),
    );
  });

  it("throws when the run is still a draft", async () => {
    dbState.results = [[draftRun()]];
    await expect(generateExports(RUN)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ExportDraftError && /locked|draft/i.test(String(err)),
    );
  });

  it("regenerating PDFs does not change the stored netPay snapshot", async () => {
    queueLockedExportReads();
    await generateExports(RUN);

    const before = String(dbState.lines[0]!.netPay);
    expect(before).toBe("42500.50");

    // Second pass: same locked snapshot; exporters must not update lines.
    queueLockedExportReads();
    dbState.lines[0]!.netPay = "42500.50";
    await generateExports(RUN);

    expect(String(dbState.lines[0]!.netPay)).toBe(before);
    const updates = dbState.calls.filter((c) => c.method === "update");
    expect(updates).toHaveLength(0);
  });
});
