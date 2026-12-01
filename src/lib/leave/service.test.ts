import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));
const mail = vi.hoisted(() => ({ sendMail: vi.fn() }));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("@/lib/recruitment/test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/email", () => mail);
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn(async () => {}) }));

import {
  decideLeave,
  LeaveAccessError,
  LeaveValidationError,
  listBalancesForEmployee,
  requestLeave,
} from "./service";

const REQ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const POL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MGR_EMP = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MGR_USER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const OTHER_USER = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const HR_USER = "11111111-1111-4111-8111-111111111111";
const EMP_USER = "22222222-2222-4222-8222-222222222222";
const BAL = "99999999-9999-4999-8999-999999999999";
const OTHER_EMP = "33333333-3333-4333-8333-333333333333";

const updated = () =>
  dbState.calls.filter((c) => c.method === "set").map((c) => c.args[0] as Record<string, unknown>);

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  mail.sendMail.mockReset();
  mail.sendMail.mockResolvedValue(undefined);
});

describe("decideLeave", () => {
  it("fails approve when balance is insufficient", async () => {
    dbState.results = [
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-05",
          days: "5",
          status: "pending",
          reason: "trip",
          decidedBy: null,
          decidedAt: null,
          createdAt: new Date(),
        },
      ],
      [{ id: HR_USER, role: "hr", email: "hr@acme.test", name: "HR" }],
      [{ id: EMP, managerId: MGR_EMP, workEmail: "asha@acme.test", firstName: "Asha", lastName: "Rao" }],
      [{ leaveYearStartMonth: 4 }],
      [{ id: BAL, daysRemaining: "2" }],
    ];
    await expect(decideLeave(REQ, "approved", HR_USER)).rejects.toBeInstanceOf(LeaveValidationError);
    expect(updated()).toHaveLength(0);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it("rejects when actor is not the employee's manager (and not hr/owner)", async () => {
    dbState.results = [
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-02",
          days: "2",
          status: "pending",
          reason: "sick",
          decidedBy: null,
          decidedAt: null,
          createdAt: new Date(),
        },
      ],
      [{ id: OTHER_USER, role: "manager", email: "other@acme.test", name: "Other" }],
      [{ id: EMP, managerId: MGR_EMP, workEmail: "asha@acme.test", firstName: "Asha", lastName: "Rao" }],
      // employee's real manager is linked to MGR_USER, not OTHER_USER
      [{ id: MGR_EMP, userId: MGR_USER }],
    ];
    await expect(decideLeave(REQ, "rejected", OTHER_USER)).rejects.toBeInstanceOf(LeaveAccessError);
    expect(updated()).toHaveLength(0);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it("decrements balance days on approve", async () => {
    dbState.results = [
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-03",
          days: "3",
          status: "pending",
          reason: "PTO",
          decidedBy: null,
          decidedAt: null,
          createdAt: new Date(),
        },
      ],
      [{ id: MGR_USER, role: "manager", email: "mgr@acme.test", name: "Manager" }],
      [{ id: EMP, managerId: MGR_EMP, workEmail: "asha@acme.test", firstName: "Asha", lastName: "Rao" }],
      [{ id: MGR_EMP, userId: MGR_USER }],
      [{ leaveYearStartMonth: 4 }],
      [{ id: BAL, daysRemaining: "10" }],
      [], // balance update
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-03",
          days: "3",
          status: "approved",
          reason: "PTO",
          decidedBy: MGR_USER,
          decidedAt: new Date(),
          createdAt: new Date(),
        },
      ],
    ];
    const out = await decideLeave(REQ, "approved", MGR_USER);
    expect(out.status).toBe("approved");
    const sets = updated();
    expect(sets.some((s) => s.daysRemaining === "7")).toBe(true);
    expect(sets.some((s) => s.status === "approved")).toBe(true);
    expect(mail.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "asha@acme.test",
        subject: expect.stringMatching(/approved/i),
      }),
    );
  });

  it("emails linked user when workEmail is null", async () => {
    dbState.results = [
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-01",
          days: "1",
          status: "pending",
          reason: "half",
          decidedBy: null,
          decidedAt: null,
          createdAt: new Date(),
        },
      ],
      [{ id: HR_USER, role: "hr", email: "hr@acme.test", name: "HR" }],
      [
        {
          id: EMP,
          managerId: MGR_EMP,
          workEmail: null,
          userId: EMP_USER,
          firstName: "Asha",
          lastName: "Rao",
        },
      ],
      [{ id: EMP_USER, email: "asha.login@acme.test" }], // linked user fallback
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-01",
          days: "1",
          status: "rejected",
          reason: "half",
          decidedBy: HR_USER,
          decidedAt: new Date(),
          createdAt: new Date(),
        },
      ],
    ];
    await decideLeave(REQ, "rejected", HR_USER);
    expect(mail.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "asha.login@acme.test" }),
    );
  });

  it("fails the decision when employee has no workEmail and no linked user email", async () => {
    dbState.results = [
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-01",
          days: "1",
          status: "pending",
          reason: "half",
          decidedBy: null,
          decidedAt: null,
          createdAt: new Date(),
        },
      ],
      [{ id: HR_USER, role: "hr", email: "hr@acme.test", name: "HR" }],
      [
        {
          id: EMP,
          managerId: MGR_EMP,
          workEmail: null,
          userId: null,
          firstName: "Asha",
          lastName: "Rao",
        },
      ],
    ];
    await expect(decideLeave(REQ, "rejected", HR_USER)).rejects.toBeInstanceOf(LeaveValidationError);
    expect(updated()).toHaveLength(0);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });
});

describe("listBalancesForEmployee", () => {
  it("denies a manager reading balances for someone outside their team", async () => {
    dbState.results = [
      [{ id: MGR_EMP }], // actor's own employee id
      [{ id: OTHER_EMP, managerId: null }], // target not on team
    ];
    await expect(
      listBalancesForEmployee(OTHER_EMP, { id: MGR_USER, role: "manager" }),
    ).rejects.toBeInstanceOf(LeaveAccessError);
  });
});

describe("requestLeave", () => {
  it("creates a pending request with inclusive day count", async () => {
    dbState.results = [
      [{ id: EMP }],
      [{ id: POL, active: true }],
      [{ leaveYearStartMonth: 4 }],
      [{ id: BAL, daysRemaining: "12" }],
      [
        {
          id: REQ,
          employeeId: EMP,
          policyId: POL,
          fromDate: "2026-06-01",
          toDate: "2026-06-03",
          days: "3",
          reason: "family",
          status: "pending",
          decidedBy: null,
          decidedAt: null,
          createdAt: new Date(),
        },
      ],
    ];
    const out = await requestLeave({
      employeeId: EMP,
      policyId: POL,
      from: "2026-06-01",
      to: "2026-06-03",
      reason: "family",
    });
    expect(out.status).toBe("pending");
    expect(out.days).toBe("3");
    const inserted = dbState.calls
      .filter((c) => c.method === "values")
      .map((c) => c.args[0] as Record<string, unknown>);
    expect(inserted.some((v) => v.status === "pending" && v.days === "3")).toBe(true);
  });
});
