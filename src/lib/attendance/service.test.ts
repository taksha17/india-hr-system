import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("@/lib/recruitment/test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn(async () => {}) }));

import {
  AttendanceFrozenError,
  AttendanceValidationError,
  freezeMonth,
  payableDays,
  setAttendanceDay,
  unfreezeMonth,
} from "./service";

const EMP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HR = "11111111-1111-4111-8111-111111111111";
const DAY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
});

describe("setAttendanceDay + freezeMonth", () => {
  it("blocks updates when the month is frozen", async () => {
    dbState.results = [
      [{ yearMonth: "2026-06", frozenAt: new Date("2026-07-01T00:00:00Z") }],
    ];
    await expect(
      setAttendanceDay({ employeeId: EMP, date: "2026-06-15", status: "present" }, { id: HR, role: "hr" }),
    ).rejects.toBeInstanceOf(AttendanceFrozenError);
    expect(dbState.calls.filter((c) => c.method === "insert" || c.method === "set")).toHaveLength(0);
  });

  it("allows updates after unfreeze", async () => {
    dbState.results = [
      [{ id: "month-1", yearMonth: "2026-06", frozenAt: new Date() }], // freeze lookup for unfreeze
      [], // unfreeze update
      [], // freeze check in setAttendanceDay (no frozen row / frozenAt null)
      [{ id: EMP }], // employee exists
      [
        {
          id: DAY,
          employeeId: EMP,
          date: "2026-06-15",
          status: "present",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ], // upsert returning
    ];
    await unfreezeMonth("2026-06", { id: HR, role: "hr" });
    const row = await setAttendanceDay(
      { employeeId: EMP, date: "2026-06-15", status: "present" },
      { id: HR, role: "hr" },
    );
    expect(row.status).toBe("present");
  });
});

describe("payableDays", () => {
  it("counts half_day as 0.5 and lists gaps for missing calendar days", async () => {
    dbState.results = [
      [
        { date: "2026-06-01", status: "present" },
        { date: "2026-06-02", status: "half_day" },
        { date: "2026-06-03", status: "absent" },
        { date: "2026-06-05", status: "leave" },
      ],
    ];
    const out = await payableDays(EMP, "2026-06");
    // present 1 + half 0.5 + absent 0 + leave 1 = 2.5
    expect(out.days).toBe(2.5);
    expect(out.gaps).toContain("2026-06-04");
    expect(out.gaps).toContain("2026-06-30");
    expect(out.gaps).not.toContain("2026-06-01");
    expect(out.gaps).not.toContain("2026-06-02");
    expect(out.gaps).toHaveLength(30 - 4);
  });

  it("rejects a malformed yearMonth", async () => {
    await expect(payableDays(EMP, "2026-6")).rejects.toBeInstanceOf(AttendanceValidationError);
  });
});

describe("freezeMonth", () => {
  it("rejects non-hr/owner roles", async () => {
    await expect(freezeMonth("2026-06", { id: HR, role: "manager" })).rejects.toThrow(/Forbidden|access/i);
  });
});
