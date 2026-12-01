const SINGLETON_CONSTRAINT = "companies_singleton_unique";
const UNIQUE_VIOLATION = "23505";

type PgErrorLike = { code?: unknown; constraint_name?: unknown; cause?: unknown };

/**
 * True only for a Postgres unique_violation on the companies singleton constraint,
 * i.e. a company already exists. Handles drizzle's wrapped errors (error.cause).
 */
export function isSingletonViolation(err: unknown, depth = 0): boolean {
  if (typeof err !== "object" || err === null || depth > 3) return false;
  const e = err as PgErrorLike;
  if (e.code === UNIQUE_VIOLATION && e.constraint_name === SINGLETON_CONSTRAINT) return true;
  return isSingletonViolation(e.cause, depth + 1);
}
