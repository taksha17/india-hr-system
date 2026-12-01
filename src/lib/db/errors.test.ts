import { describe, expect, it } from "vitest";
import { isSingletonViolation } from "./errors";

const pgError = (code: string, constraint_name?: string) =>
  Object.assign(new Error("pg"), { code, constraint_name });

describe("isSingletonViolation", () => {
  it("matches a unique violation on the singleton constraint", () => {
    expect(isSingletonViolation(pgError("23505", "companies_singleton_unique"))).toBe(true);
  });

  it("matches when wrapped by drizzle (error.cause)", () => {
    const wrapped = new Error("Failed query", { cause: pgError("23505", "companies_singleton_unique") });
    expect(isSingletonViolation(wrapped)).toBe(true);
  });

  it("does not match other unique violations", () => {
    expect(isSingletonViolation(pgError("23505", "users_email_unique"))).toBe(false);
  });

  it("does not match connection or other database errors", () => {
    expect(isSingletonViolation(pgError("ECONNREFUSED"))).toBe(false);
    expect(isSingletonViolation(pgError("57P01"))).toBe(false);
    expect(isSingletonViolation(new Error("boom"))).toBe(false);
    expect(isSingletonViolation(null)).toBe(false);
    expect(isSingletonViolation("string")).toBe(false);
  });
});
