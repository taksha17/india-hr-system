import { describe, expect, it } from "vitest";
import { allowAttempt, resetAttempts } from "./rate-limit";

describe("login rate limit", () => {
  it("blocks after 10 attempts in a window and recovers after it", () => {
    const key = "1.2.3.4:a@b.in";
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(allowAttempt(key, t0)).toBe(true);
    expect(allowAttempt(key, t0)).toBe(false);
    expect(allowAttempt(key, t0 + 16 * 60 * 1000)).toBe(true);
    resetAttempts(key);
  });
});
