// Minimal in-memory fixed-window limiter (single-process, single-install app).
// Keyed by caller-chosen strings; buckets are pruned lazily so the map can't grow unbounded.

export type RateLimiter = {
  /** Returns true if the attempt is allowed, false if the key is over the limit. */
  allow(key: string, now?: number): boolean;
  reset(key: string): void;
};

const PRUNE_AT = 5_000;

export function createRateLimiter(opts: { windowMs: number; max: number }): RateLimiter {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    allow(key, now = Date.now()) {
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        if (hits.size >= PRUNE_AT) {
          for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
        }
        hits.set(key, { count: 1, resetAt: now + opts.windowMs });
        return true;
      }
      entry.count += 1;
      return entry.count <= opts.max;
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });

/** Login attempts: 10 per 15 minutes per key. */
export function allowAttempt(key: string, now = Date.now()): boolean {
  return loginLimiter.allow(key, now);
}

export function resetAttempts(key: string): void {
  loginLimiter.reset(key);
}
