import { beforeEach, describe, expect, it, vi } from "vitest";

const writeAuditMock = vi.hoisted(() => vi.fn(async () => {}));
const sendMailMock = vi.hoisted(() => vi.fn(async () => {}));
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
vi.mock("@/lib/email", () => ({ sendMail: sendMailMock }));
vi.mock("@/lib/audit", () => ({ writeAudit: writeAuditMock, REDACTED: "[REDACTED]" }));

import { acceptInvite, createInvite, InviteError } from "./invites";

const OWNER = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "owner" as const };
const INVITE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const EMPLOYEE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  writeAuditMock.mockClear();
  sendMailMock.mockClear();
});

describe("createInvite / acceptInvite", () => {
  it("accepts a valid invite once", async () => {
    dbState.results = [
      // createInvite: no existing user
      [],
      // createInvite: insert invite
      [{ id: INVITE_ID }],
      // acceptInvite: load invite (valid, unaccepted)
      [
        {
          id: INVITE_ID,
          email: "hr@example.com",
          name: "Pat HR",
          role: "hr",
          expiresAt: new Date(Date.now() + 86_400_000),
          acceptedAt: null,
          employeeId: null,
          createdBy: OWNER.id,
          createdAt: new Date(),
        },
      ],
      // acceptInvite: no existing user by email
      [],
      // acceptInvite: insert user
      [{ id: USER_ID }],
      // acceptInvite: update invite acceptedAt
      [],
      // second acceptInvite: already accepted
      [
        {
          id: INVITE_ID,
          email: "hr@example.com",
          name: "Pat HR",
          role: "hr",
          expiresAt: new Date(Date.now() + 86_400_000),
          acceptedAt: new Date(),
          employeeId: null,
          createdBy: OWNER.id,
          createdAt: new Date(),
        },
      ],
    ];

    const { acceptPath } = await createInvite(OWNER, {
      email: "hr@example.com",
      name: "Pat HR",
      role: "hr",
    });
    expect(acceptPath).toMatch(/^\/invite\/[A-Za-z0-9_-]+$/);
    expect(sendMailMock).toHaveBeenCalledOnce();
    const mailArg = (sendMailMock.mock.calls as unknown as Array<[unknown]>)[0]?.[0] as {
      to: string;
      subject: string;
      text: string;
    };
    expect(mailArg).toMatchObject({
      to: "hr@example.com",
      subject: expect.stringMatching(/invite/i),
    });
    expect(mailArg.text).toContain(acceptPath);

    const token = acceptPath.split("/").pop()!;
    const first = await acceptInvite(token, "Str0ng-Passw0rd!");
    expect(first.userId).toBeTruthy();
    await expect(acceptInvite(token, "Str0ng-Passw0rd!")).rejects.toMatchObject({
      status: 410,
    });
  });

  it("links employee.userId on accept when invite has employeeId", async () => {
    dbState.results = [
      // createInvite: no existing user
      [],
      // createInvite: load employee (unlinked, active)
      [{ id: EMPLOYEE_ID, userId: null, exitDate: null }],
      // createInvite: insert invite
      [{ id: INVITE_ID }],
      // acceptInvite: load invite
      [
        {
          id: INVITE_ID,
          email: "emp@example.com",
          name: "Sam Emp",
          role: "employee",
          expiresAt: new Date(Date.now() + 86_400_000),
          acceptedAt: null,
          employeeId: EMPLOYEE_ID,
          createdBy: OWNER.id,
          createdAt: new Date(),
        },
      ],
      // acceptInvite: no existing user
      [],
      // acceptInvite: insert user
      [{ id: USER_ID }],
      // acceptInvite: update employee.userId (returning linked)
      [{ id: EMPLOYEE_ID }],
      // acceptInvite: update invite acceptedAt
      [],
    ];

    const { acceptPath } = await createInvite(OWNER, {
      email: "emp@example.com",
      name: "Sam Emp",
      role: "employee",
      employeeId: EMPLOYEE_ID,
    });
    const token = acceptPath.split("/").pop()!;
    const result = await acceptInvite(token, "Str0ng-Passw0rd!");
    expect(result.userId).toBe(USER_ID);
    expect(dbState.calls.some((c) => c.method === "update")).toBe(true);
    expect(writeAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user_invite.accept",
        after: expect.objectContaining({ employeeId: EMPLOYEE_ID, userId: USER_ID }),
      }),
      expect.anything(),
    );
  });

  it("rejects accept when employee is already linked to another user", async () => {
    dbState.results = [
      // acceptInvite: load invite with employeeId
      [
        {
          id: INVITE_ID,
          email: "emp@example.com",
          name: "Sam Emp",
          role: "employee",
          expiresAt: new Date(Date.now() + 86_400_000),
          acceptedAt: null,
          employeeId: EMPLOYEE_ID,
          createdBy: OWNER.id,
          createdAt: new Date(),
        },
      ],
      // acceptInvite: no existing user by email
      [],
      // acceptInvite: insert user
      [{ id: USER_ID }],
      // acceptInvite: employee update returns empty (already linked)
      [],
    ];

    await expect(
      acceptInvite("already-linked-tokenxx", "Str0ng-Passw0rd!"),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/already linked/i),
    });
  });

  it("rejects createInvite when employee is already linked", async () => {
    dbState.results = [
      // no existing user
      [],
      // employee already has userId
      [{ id: EMPLOYEE_ID, userId: USER_ID, exitDate: null }],
    ];
    await expect(
      createInvite(OWNER, {
        email: "emp@example.com",
        name: "Sam Emp",
        role: "employee",
        employeeId: EMPLOYEE_ID,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("rejects inviting role owner", async () => {
    await expect(
      createInvite(OWNER, { email: "x@y.z", name: "X", role: "owner" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(dbState.calls).toHaveLength(0);
  });

  it("rejects expired invites closed", async () => {
    dbState.results = [
      [
        {
          id: INVITE_ID,
          email: "hr@example.com",
          name: "Pat HR",
          role: "hr",
          expiresAt: new Date(Date.now() - 1000),
          acceptedAt: null,
          employeeId: null,
          createdBy: OWNER.id,
          createdAt: new Date(),
        },
      ],
    ];
    await expect(
      acceptInvite("expired-raw-token-value-xx", "Str0ng-Passw0rd!"),
    ).rejects.toMatchObject({
      status: 410,
    });
    expect(dbState.calls.some((c) => c.method === "insert")).toBe(false);
  });

  it("forbids actors without users:manage", async () => {
    await expect(
      createInvite(
        { id: OWNER.id, role: "employee" },
        { email: "a@b.c", name: "A", role: "hr" },
      ),
    ).rejects.toBeInstanceOf(InviteError);
    await expect(
      createInvite(
        { id: OWNER.id, role: "employee" },
        { email: "a@b.c", name: "A", role: "hr" },
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});
