import { beforeEach, describe, expect, it, vi } from "vitest";

const writeAuditMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
  transactions: 0,
}));

vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit")>()),
  writeAudit: writeAuditMock,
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

import { updateCompanySettings } from "./settings";

const OWNER = "33333333-3333-4333-8333-333333333333";

const baseCompany = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  singleton: true,
  legalName: "Acme Pvt Ltd",
  displayName: null as string | null,
  logoPath: null as string | null,
  accentColor: null as string | null,
  gstin: null,
  pan: null,
  tan: null,
  pfRegistration: null,
  esiRegistration: null,
  ptRegistration: null,
  registeredAddress: null,
  workStates: [] as string[],
  financialYearStartMonth: 4,
  leaveYearStartMonth: 4,
  rulesVerifiedAt: null as Date | null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  dbState.transactions = 0;
  writeAuditMock.mockClear();
});

describe("updateCompanySettings", () => {
  it("rejects invalid accentColor", async () => {
    await expect(updateCompanySettings(OWNER, { accentColor: "red" })).rejects.toMatchObject({
      status: 400,
    });
    expect(dbState.calls).toHaveLength(0);
    expect(writeAuditMock).not.toHaveBeenCalled();
  });

  it("accepts #0A5C4F and persists displayName", async () => {
    const updated = {
      ...baseCompany,
      displayName: "Hrify Demo",
      accentColor: "#0A5C4F",
      updatedAt: new Date("2026-12-01T00:00:00Z"),
    };
    dbState.results = [[baseCompany], [updated]];

    const c = await updateCompanySettings(OWNER, {
      displayName: "Hrify Demo",
      accentColor: "#0A5C4F",
    });

    expect(c.displayName).toBe("Hrify Demo");
    expect(c.accentColor).toBe("#0A5C4F");

    const setCall = dbState.calls.find((c) => c.method === "set");
    expect(setCall?.args[0]).toMatchObject({
      displayName: "Hrify Demo",
      accentColor: "#0A5C4F",
    });

    expect(writeAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: OWNER,
        action: "company:update_settings",
        entityType: "company",
        entityId: baseCompany.id,
      }),
      expect.anything(),
    );
  });

  it("accepts null accentColor to clear branding accent", async () => {
    const updated = { ...baseCompany, accentColor: null, updatedAt: new Date() };
    dbState.results = [[{ ...baseCompany, accentColor: "#0A5C4F" }], [updated]];

    const c = await updateCompanySettings(OWNER, { accentColor: null });
    expect(c.accentColor).toBeNull();
  });
});
