import { describe, expect, it } from "vitest";
import { allowAttempt, createRateLimiter, resetAttempts } from "./rate-limit";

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

describe("createRateLimiter", () => {
  it("allows `max` per window per key, independently, and recovers after the window", () => {
    const l = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });
    const t0 = 5_000_000;
    for (let i = 0; i < 5; i++) expect(l.allow("ip-a", t0)).toBe(true);
    expect(l.allow("ip-a", t0 + 1000)).toBe(false);
    expect(l.allow("ip-b", t0)).toBe(true);
    expect(l.allow("ip-a", t0 + 61 * 60 * 1000)).toBe(true);
  });
});
