import { getDb, schema, type DbClient } from "@/lib/db/client";
import { VAULT_FIELDS } from "@/lib/vault-fields";

export const REDACTED = "[REDACTED]";

const SECRET_KEYS: ReadonlySet<string> = new Set(VAULT_FIELDS);

/**
 * Deep copy of `value` with every vault field replaced by a redacted marker,
 * so plaintext Aadhaar/PAN/bank details can never reach the audit log.
 */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_KEYS.has(k) ? REDACTED : redactSecrets(v),
      ]),
    );
  }
  return value;
}

export type AuditInput = {
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
};

/**
 * Pass `client` (a transaction handle) when the audited change is written in a
 * transaction, so the audit row commits or rolls back together with it.
 */
export async function writeAudit(input: AuditInput, client: DbClient = getDb()): Promise<void> {
  await client
    .insert(schema.auditEvents)
    .values({
      actorId: input.actorId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: input.before === undefined ? null : redactSecrets(input.before),
      after: input.after === undefined ? null : redactSecrets(input.after),
    });
}
