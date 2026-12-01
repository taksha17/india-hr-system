import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { REDACTED, writeAudit } from "@/lib/audit";
import { can, ROLES, type Role } from "@/lib/auth/rbac";
import { getDb, schema, type DbClient } from "@/lib/db/client";
import { VAULT_FIELDS, type VaultDto, type VaultField } from "@/lib/vault-fields";

export type { VaultDto } from "@/lib/vault-fields";

const IV_LEN = 12;
const TAG_LEN = 16;

/**
 * ENCRYPTION_KEY: 32 bytes as 64 hex chars, or base64 decoding to 32 bytes.
 * Throws immediately on anything else (never silently falls back).
 */
function getKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("ENCRYPTION_KEY is not set (need 32 bytes, hex or base64)");
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) {
    const key = Buffer.from(raw, "base64");
    if (key.length === 32) return key;
  }
  throw new Error("ENCRYPTION_KEY is invalid: must be 32 bytes as 64 hex chars or base64");
}

/** AES-256-GCM. Output is base64(iv[12] || authTag[16] || ciphertext). */
export function encryptField(plaintext: string): string {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}

/** Throws if the ciphertext is malformed, tampered with, or the key differs. */
export function decryptField(ciphertext: string): string {
  const buf = Buffer.from(ciphertext, "base64");
  if (buf.length < IV_LEN + TAG_LEN) throw new Error("Invalid ciphertext");
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const data = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export class VaultAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "VaultAccessError";
  }
}

export class VaultNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Vault not found") {
    super(message);
    this.name = "VaultNotFoundError";
  }
}

const COLUMN: Record<VaultField, keyof typeof schema.employeeVaults.$inferSelect> = {
  aadhaar: "aadhaarEnc",
  pan: "panEnc",
  uan: "uanEnc",
  bankAccount: "bankAccountEnc",
  ifsc: "ifscEnc",
  nominee: "nomineeEnc",
};

async function requireVaultActor(
  client: DbClient,
  actorId: string,
  action: "vault:read" | "vault:write",
) {
  const [actor] = await client
    .select({ id: schema.users.id, role: schema.users.role, active: schema.users.active })
    .from(schema.users)
    .where(eq(schema.users.id, actorId))
    .limit(1);
  if (!actor || !actor.active || !ROLES.includes(actor.role as Role) || !can(actor.role as Role, action)) {
    throw new VaultAccessError();
  }
}

/**
 * Decrypts an employee's vault for an owner/hr actor and records a
 * `vault:read` audit event in the same transaction. Plaintext is only returned
 * after the audit row is written; a failed audit write fails the read.
 */
export async function readVault(employeeId: string, actorId: string): Promise<VaultDto> {
  return getDb().transaction(async (tx) => {
    await requireVaultActor(tx, actorId, "vault:read");

    const [row] = await tx
      .select()
      .from(schema.employeeVaults)
      .where(eq(schema.employeeVaults.employeeId, employeeId))
      .limit(1);
    if (!row) throw new VaultNotFoundError();

    const dto = {} as VaultDto;
    for (const field of VAULT_FIELDS) {
      const enc = row[COLUMN[field]] as string | null;
      dto[field] = enc == null ? null : decryptField(enc);
    }

    await writeAudit(
      { actorId, action: "vault:read", entityType: "employee_vault", entityId: employeeId },
      tx,
    );
    return dto;
  });
}

/**
 * Upserts vault fields (only those provided; null clears) for an owner/hr
 * actor. The upsert and its audit event share one transaction: if the audit
 * insert fails, the vault change rolls back. The audit records redacted
 * markers, never plaintext.
 */
export async function writeVault(
  employeeId: string,
  actorId: string,
  input: Partial<VaultDto>,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await requireVaultActor(tx, actorId, "vault:write");

    const values: Record<string, string | null> = {};
    const changed: Record<string, string> = {};
    for (const field of VAULT_FIELDS) {
      if (input[field] === undefined) continue;
      const v = input[field];
      values[COLUMN[field]] = v == null ? null : encryptField(v);
      changed[field] = REDACTED;
    }

    const [existing] = await tx
      .select({ employeeId: schema.employeeVaults.employeeId })
      .from(schema.employeeVaults)
      .where(eq(schema.employeeVaults.employeeId, employeeId))
      .limit(1);

    await tx
      .insert(schema.employeeVaults)
      .values({ employeeId, ...values })
      .onConflictDoUpdate({
        target: schema.employeeVaults.employeeId,
        set: { ...values, updatedAt: new Date() },
      });

    await writeAudit(
      {
        actorId,
        action: "vault:write",
        entityType: "employee_vault",
        entityId: employeeId,
        before: existing ? { exists: true } : null,
        after: changed,
      },
      tx,
    );
  });
}
