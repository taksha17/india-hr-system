import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendMailMock = vi.hoisted(() => vi.fn(async () => {}));
const readVaultMock = vi.hoisted(() =>
  vi.fn(
    async (): Promise<{
      aadhaar: string | null;
      pan: string | null;
      uan: string | null;
      bankAccount: string | null;
      ifsc: string | null;
      nominee: string | null;
    }> => ({
      aadhaar: null,
      pan: "ABCDE1234F",
      uan: "100234567890",
      bankAccount: "123456789012",
      ifsc: "HDFC0001234",
      nominee: null,
    }),
  ),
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
const writeAuditMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/audit", () => ({ writeAudit: writeAuditMock, REDACTED: "[REDACTED]" }));

import {
  ExportBankDetailsError,
  ExportDraftError,
  fyQuarter,
  generateExports,
  generateForm16ForFy,
} from "./exports";

const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_APR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const EMP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const HR = "11111111-1111-4111-8111-111111111111";
const LINE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const LINE_APR = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";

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

/**
 * Queue DB results for generateExports.
 * Extra selects: locked runs in FY quarter + their lines (+ employees if needed).
 */
function queueLockedExportReads(opts?: { quarterRuns?: unknown[]; quarterLines?: unknown[] }) {
  dbState.lines = [lineRow()];
  const quarterRuns = opts?.quarterRuns ?? [lockedRun()];
  const quarterLines = opts?.quarterLines ?? [...dbState.lines];
  dbState.results = [
    [lockedRun()], // load run
    [...dbState.lines], // load lines
    [employeeRow()], // employees for line ids
    [companyRow()], // company
    quarterRuns, // locked runs in quarter
    quarterLines, // all lines for those runs
    [employeeRow()], // employees for quarter aggregate (if needed)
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
  writeAuditMock.mockReset();
  readVaultMock.mockReset();
  readVaultMock.mockImplementation(async () => ({
    aadhaar: null,
    pan: "ABCDE1234F",
    uan: "100234567890",
    bankAccount: "123456789012",
    ifsc: "HDFC0001234",
    nominee: null,
  }));
});

afterEach(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
  delete process.env.UPLOADS_DIR;
});

describe("fyQuarter", () => {
  it("maps June to FY Q1 for April FY start", () => {
    const q = fyQuarter("2026-06", 4);
    expect(q).toEqual({
      fyLabel: "2026-27",
      quarter: 1,
      months: ["2026-04", "2026-05", "2026-06"],
    });
  });
});

describe("generateExports", () => {
  it("on a locked run creates expected export filenames (no eager Form 16)", async () => {
    queueLockedExportReads();

    await generateExports(RUN);

    const dir = path.join(uploadsDir, "exports", RUN);
    const top = await readdir(dir);
    expect(top).toEqual(
      expect.arrayContaining(["bank.csv", "pf_ecr.txt", "esi.csv", "pt_statement.csv", "payslips"]),
    );
    expect(top).not.toContain("form16");
    expect(top).not.toContain("form24q.csv");

    const payslips = await readdir(path.join(dir, "payslips"));
    expect(payslips).toContain("EMP-0001.pdf");

    const bank = await readFile(path.join(dir, "bank.csv"), "utf8");
    const header = bank.trim().split("\n")[0];
    expect(header).toBe("beneficiary_name,account_number,ifsc,amount,narration");
    expect(bank).toContain("Ada Lovelace");
    expect(bank).toContain("123456789012");
    expect(bank).toContain("HDFC0001234");
    expect(bank).toContain("42500.50");

    const f24 = await readFile(
      path.join(uploadsDir, "exports", "filings", "form24q", "2026-27-Q1.csv"),
      "utf8",
    );
    expect(f24).toContain("employee_code,employee_pan,year_month,tds_amount,net_pay");
    expect(f24).toContain("2026-06");
    expect(f24).toContain("161.50");

    expect(readVaultMock).toHaveBeenCalledWith(EMP, HR);
    expect(writeAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: HR,
        action: "payroll:export",
        entityType: "payroll_run",
        entityId: RUN,
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "ada@example.com",
        subject: expect.stringMatching(/payslip ready/i),
      }),
    );
  });

  it("writes Form 24Q as a quarter aggregate including other locked months", async () => {
    const aprRun = lockedRun({ id: RUN_APR, yearMonth: "2026-04" });
    const aprLine = lineRow({
      id: LINE_APR,
      runId: RUN_APR,
      netPay: "40000.00",
      linesJson: [
        { code: "BASIC", amount: 30000, kind: "earning" },
        { code: "TDS", amount: 100, kind: "deduction" },
      ],
    });
    queueLockedExportReads({
      quarterRuns: [aprRun, lockedRun()],
      quarterLines: [aprLine, lineRow()],
    });

    await generateExports(RUN);

    const f24 = await readFile(
      path.join(uploadsDir, "exports", "filings", "form24q", "2026-27-Q1.csv"),
      "utf8",
    );
    expect(f24).toContain("2026-04");
    expect(f24).toContain("2026-06");
    expect(f24).toContain("100.00");
    expect(f24).toContain("161.50");
  });

  it("throws when the run is still a draft", async () => {
    dbState.results = [[draftRun()]];
    await expect(generateExports(RUN)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ExportDraftError && /locked|draft/i.test(String(err)),
    );
  });

  it("hard-fails bank.csv when a payable employee lacks bank details", async () => {
    readVaultMock.mockImplementation(async () => ({
      aadhaar: null,
      pan: "ABCDE1234F",
      uan: "100234567890",
      bankAccount: null,
      ifsc: null,
      nominee: null,
    }));
    queueLockedExportReads();
    await expect(generateExports(RUN)).rejects.toBeInstanceOf(ExportBankDetailsError);
    await expect(
      access(path.join(uploadsDir, "exports", RUN, "bank.csv")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("regenerating PDFs does not change netPay and does not re-email once notified", async () => {
    queueLockedExportReads();
    await generateExports(RUN);
    expect(sendMailMock).toHaveBeenCalledTimes(1);

    const before = String(dbState.lines[0]!.netPay);
    expect(before).toBe("42500.50");

    queueLockedExportReads();
    dbState.lines[0]!.netPay = "42500.50";
    await generateExports(RUN);

    expect(String(dbState.lines[0]!.netPay)).toBe(before);
    expect(dbState.calls.filter((c) => c.method === "update")).toHaveLength(0);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });

  it("skips payslip-ready email when .payslip-notified marker already exists", async () => {
    queueLockedExportReads();
    await generateExports(RUN);
    queueLockedExportReads();
    await generateExports(RUN);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });

  it("emails on first successful regen after a failed lock-time export", async () => {
    readVaultMock.mockImplementation(async () => ({
      aadhaar: null,
      pan: "ABCDE1234F",
      uan: "100234567890",
      bankAccount: null,
      ifsc: null,
      nominee: null,
    }));
    queueLockedExportReads();
    await expect(generateExports(RUN)).rejects.toBeInstanceOf(ExportBankDetailsError);
    expect(sendMailMock).not.toHaveBeenCalled();
    await expect(
      access(path.join(uploadsDir, "exports", RUN, ".payslip-notified")),
    ).rejects.toMatchObject({ code: "ENOENT" });

    // Recovery regen (UI posts without notify) — bank fixed, marker still absent → email.
    readVaultMock.mockImplementation(async () => ({
      aadhaar: null,
      pan: "ABCDE1234F",
      uan: "100234567890",
      bankAccount: "123456789012",
      ifsc: "HDFC0001234",
      nominee: null,
    }));
    queueLockedExportReads();
    await generateExports(RUN);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "ada@example.com",
        subject: expect.stringMatching(/payslip ready/i),
      }),
    );
    await access(path.join(uploadsDir, "exports", RUN, ".payslip-notified"));
  });
});

describe("generateForm16ForFy", () => {
  it("writes Form 16 PDFs under filings for the FY from locked runs", async () => {
    dbState.results = [
      [companyRow()],
      [lockedRun()], // locked runs in FY months
      [lineRow()],
      [employeeRow()],
    ];

    await generateForm16ForFy("2026-27", HR);

    const pdf = path.join(uploadsDir, "exports", "filings", "form16", "2026-27", "EMP-0001.pdf");
    const buf = await readFile(pdf);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });
});
