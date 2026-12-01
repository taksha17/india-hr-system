import { beforeEach, describe, expect, it, vi } from "vitest";

const inserted = vi.hoisted(() => ({ values: [] as Record<string, unknown>[] }));

vi.mock("@/lib/db/client", () => ({
  getDb: () => ({
    insert: () => ({
      values: async (v: Record<string, unknown>) => {
        inserted.values.push(v);
      },
    }),
  }),
  schema: { auditEvents: {} },
}));

import { REDACTED, redactSecrets, writeAudit } from "./audit";

describe("writeAudit", () => {
  beforeEach(() => {
    inserted.values = [];
  });

  const base = { actorId: "u1", action: "employee:update", entityType: "employee", entityId: "e1" };

  it("inserts one row with the given fields", async () => {
    await writeAudit({ ...base, before: { name: "A" }, after: { name: "B" } });
    expect(inserted.values).toHaveLength(1);
    expect(inserted.values[0]).toMatchObject({
      actorId: "u1",
      action: "employee:update",
      entityType: "employee",
      entityId: "e1",
      before: { name: "A" },
      after: { name: "B" },
    });
  });

  it("writes through a provided transaction client instead of the shared db", async () => {
    const txRows: Record<string, unknown>[] = [];
    const tx = { insert: () => ({ values: async (v: Record<string, unknown>) => void txRows.push(v) }) };
    await writeAudit(base, tx as never);
    expect(txRows).toHaveLength(1);
    expect(inserted.values).toHaveLength(0);
  });

  it("stores null for omitted before/after", async () => {
    await writeAudit(base);
    expect(inserted.values[0]).toMatchObject({ before: null, after: null });
  });

  it("never stores plaintext vault fields in before/after", async () => {
    await writeAudit({
      ...base,
      before: { aadhaar: "123456789012", name: "A" },
      after: {
        aadhaar: "999999999999",
        pan: "ABCDE1234F",
        uan: "1",
        bankAccount: "0001",
        ifsc: "HDFC0001234",
        nominee: "Asha",
        nested: { pan: "ZZZZZ9999Z" },
        list: [{ bankAccount: "42" }],
        name: "B",
      },
    });
    const row = inserted.values[0];
    const json = JSON.stringify(row);
    for (const secret of ["123456789012", "999999999999", "ABCDE1234F", "HDFC0001234", "Asha", "ZZZZZ9999Z", "0001"]) {
      expect(json).not.toContain(secret);
    }
    expect(row.before).toEqual({ aadhaar: REDACTED, name: "A" });
    expect((row.after as Record<string, unknown>).name).toBe("B");
    expect((row.after as Record<string, unknown>).pan).toBe(REDACTED);
  });
});

describe("redactSecrets", () => {
  it("does not mutate its input and passes primitives through", () => {
    const input = { aadhaar: "1", ok: 2 };
    expect(redactSecrets(input)).toEqual({ aadhaar: REDACTED, ok: 2 });
    expect(input.aadhaar).toBe("1");
    expect(redactSecrets(null)).toBeNull();
    expect(redactSecrets("x")).toBe("x");
  });
});
