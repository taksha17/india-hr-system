import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HEX_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const writeAuditMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
// Fake db with real commit/rollback semantics: writes made through a
// transaction handle are staged and only land in `upserts` if the callback
// resolves. Writes made outside a transaction land immediately, so code that
// bypasses the tx shows up as a non-rolled-back write.
const dbState = vi.hoisted(() => ({
  selects: [] as unknown[][],
  upserts: [] as Record<string, unknown>[],
  txHandles: [] as object[],
  transactions: 0,
}));

vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit")>()),
  writeAudit: writeAuditMock,
}));
vi.mock("@/lib/db/client", () => {
  const chain = () => {
    const rows = dbState.selects.shift() ?? [];
    const q: Record<string, unknown> = {
      from: () => q,
      where: () => q,
      limit: () => Promise.resolve(rows),
    };
    return q;
  };
  const makeClient = (sink: Record<string, unknown>[]) => ({
    select: () => chain(),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        onConflictDoUpdate: async () => {
          sink.push(v);
        },
      }),
    }),
  });
  const db = {
    ...makeClient(dbState.upserts),
    transaction: async (cb: (tx: object) => Promise<unknown>) => {
      dbState.transactions++;
      const staged: Record<string, unknown>[] = [];
      const tx = makeClient(staged);
      dbState.txHandles.push(tx);
      const result = await cb(tx); // throws => staged writes are discarded (rollback)
      dbState.upserts.push(...staged); // commit
      return result;
    },
  };
  return {
    getDb: () => db,
    schema: { users: {}, employeeVaults: {} },
  };
});

import {
  decryptField,
  encryptField,
  readVault,
  writeVault,
  VaultAccessError,
  VaultNotFoundError,
} from "./vault";

describe("vault field encryption", () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = HEX_KEY;
  });

  it("round-trips plaintext", () => {
    const ct = encryptField("ABCDE1234F");
    expect(ct).not.toContain("ABCDE1234F");
    expect(decryptField(ct)).toBe("ABCDE1234F");
  });

  it("round-trips empty and unicode strings", () => {
    expect(decryptField(encryptField(""))).toBe("");
    expect(decryptField(encryptField("नामांकित ✓"))).toBe("नामांकित ✓");
  });

  it("uses a random IV so equal plaintexts differ", () => {
    expect(encryptField("same")).not.toBe(encryptField("same"));
  });

  it("throws on tampered ciphertext", () => {
    const buf = Buffer.from(encryptField("123412341234"), "base64");
    buf[buf.length - 1] ^= 0x01;
    expect(() => decryptField(buf.toString("base64"))).toThrow();
  });

  it("throws on truncated or garbage ciphertext", () => {
    expect(() => decryptField("")).toThrow();
    expect(() => decryptField("AAAA")).toThrow();
  });

  it("fails to decrypt under a different key", () => {
    const ct = encryptField("secret");
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("hex");
    expect(() => decryptField(ct)).toThrow();
  });

  it("accepts a base64 key that decodes to 32 bytes", () => {
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    expect(decryptField(encryptField("x"))).toBe("x");
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["short hex", "abcd"],
    ["non-hex 64 chars", "z".repeat(64)],
    ["base64 of 16 bytes", randomBytes(16).toString("base64")],
    ["base64 of 33 bytes", randomBytes(33).toString("base64")],
  ])("fails fast on invalid ENCRYPTION_KEY (%s)", (_n, value) => {
    if (value === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = value;
    expect(() => encryptField("x")).toThrow(/ENCRYPTION_KEY/);
  });
});

describe("readVault", () => {
  const employeeId = "11111111-1111-4111-8111-111111111111";
  const actorId = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = HEX_KEY;
    writeAuditMock.mockClear();
    dbState.selects = [];
  });
  afterEach(() => {
    dbState.selects = [];
  });

  const vaultRow = () => ({
    employeeId,
    aadhaarEnc: encryptField("123456789012"),
    panEnc: encryptField("ABCDE1234F"),
    uanEnc: encryptField("100200300400"),
    bankAccountEnc: encryptField("000123456789"),
    ifscEnc: encryptField("HDFC0001234"),
    nomineeEnc: encryptField("Asha Rao"),
  });

  it("decrypts for hr and writes exactly one vault:read audit row without plaintext", async () => {
    dbState.selects = [[{ id: actorId, role: "hr", active: true }], [vaultRow()]];
    const dto = await readVault(employeeId, actorId);
    expect(dto).toEqual({
      aadhaar: "123456789012",
      pan: "ABCDE1234F",
      uan: "100200300400",
      bankAccount: "000123456789",
      ifsc: "HDFC0001234",
      nominee: "Asha Rao",
    });
    expect(writeAuditMock).toHaveBeenCalledTimes(1);
    expect(writeAuditMock).toHaveBeenCalledWith(
      { actorId, action: "vault:read", entityType: "employee_vault", entityId: employeeId },
      dbState.txHandles[0], // audited on the same transaction as the read
    );
  });

  it("allows owner", async () => {
    dbState.selects = [[{ id: actorId, role: "owner", active: true }], [vaultRow()]];
    await expect(readVault(employeeId, actorId)).resolves.toBeDefined();
  });

  it.each(["manager", "employee"])("denies %s and does not read or audit-as-read", async (role) => {
    dbState.selects = [[{ id: actorId, role, active: true }], [vaultRow()]];
    await expect(readVault(employeeId, actorId)).rejects.toBeInstanceOf(VaultAccessError);
    expect(writeAuditMock).not.toHaveBeenCalledWith(expect.objectContaining({ action: "vault:read" }));
  });

  it("denies unknown or inactive actors", async () => {
    dbState.selects = [[]];
    await expect(readVault(employeeId, actorId)).rejects.toBeInstanceOf(VaultAccessError);
    dbState.selects = [[{ id: actorId, role: "hr", active: false }]];
    await expect(readVault(employeeId, actorId)).rejects.toBeInstanceOf(VaultAccessError);
  });

  it("throws not-found (no audit) when the employee has no vault", async () => {
    dbState.selects = [[{ id: actorId, role: "hr", active: true }], []];
    await expect(readVault(employeeId, actorId)).rejects.toBeInstanceOf(VaultNotFoundError);
    expect(writeAuditMock).not.toHaveBeenCalled();
  });

  it("does not return data if the audit write fails", async () => {
    writeAuditMock.mockRejectedValueOnce(new Error("db down"));
    dbState.selects = [[{ id: actorId, role: "hr", active: true }], [vaultRow()]];
    await expect(readVault(employeeId, actorId)).rejects.toThrow("db down");
  });
});

describe("writeVault", () => {
  const employeeId = "11111111-1111-4111-8111-111111111111";
  const actorId = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = HEX_KEY;
    writeAuditMock.mockClear();
    dbState.selects = [];
    dbState.upserts.length = 0;
    dbState.txHandles.length = 0;
    dbState.transactions = 0;
  });

  it("encrypts values and audits only redacted markers", async () => {
    dbState.selects = [[{ id: actorId, role: "hr", active: true }], []];
    await writeVault(employeeId, actorId, { aadhaar: "123456789012", pan: "ABCDE1234F" });
    expect(dbState.upserts).toHaveLength(1);
    const stored = dbState.upserts[0];
    expect(JSON.stringify(stored)).not.toContain("123456789012");
    expect(decryptField(stored.aadhaarEnc as string)).toBe("123456789012");
    expect(stored).not.toHaveProperty("uanEnc");

    expect(writeAuditMock).toHaveBeenCalledTimes(1);
    expect(writeAuditMock.mock.calls[0][1]).toBe(dbState.txHandles[0]); // same tx as the upsert
    const call = (writeAuditMock.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(call.action).toBe("vault:write");
    expect(call.after).toEqual({ aadhaar: "[REDACTED]", pan: "[REDACTED]" });
    expect(JSON.stringify(call)).not.toContain("ABCDE1234F");
  });

  it("denies managers", async () => {
    dbState.selects = [[{ id: actorId, role: "manager", active: true }]];
    await expect(writeVault(employeeId, actorId, { pan: "X" })).rejects.toBeInstanceOf(VaultAccessError);
    expect(dbState.upserts).toHaveLength(0);
  });

  it("rolls back the vault upsert when the audit insert fails", async () => {
    writeAuditMock.mockRejectedValueOnce(new Error("audit insert failed"));
    dbState.selects = [[{ id: actorId, role: "hr", active: true }], []];
    await expect(writeVault(employeeId, actorId, { aadhaar: "123456789012" })).rejects.toThrow(
      "audit insert failed",
    );
    // The upsert was attempted inside the transaction, but nothing was committed.
    expect(dbState.transactions).toBe(1);
    expect(dbState.upserts).toHaveLength(0);
  });

  it("commits the upsert when the audit insert succeeds (control for the rollback test)", async () => {
    dbState.selects = [[{ id: actorId, role: "hr", active: true }], []];
    await writeVault(employeeId, actorId, { aadhaar: "123456789012" });
    expect(dbState.upserts).toHaveLength(1);
  });
});
