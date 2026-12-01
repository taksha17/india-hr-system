// Minimal in-memory fixed-window limiter (single-process, single-install app).
// Keyed by caller-chosen strings; buckets are pruned lazily so the map can't grow unbounded.

export type RateLimiter = {
  /** Returns true if the attempt is allowed, false if the key is over the limit. */
  allow(key: string, now?: number): boolean;
  reset(key: string): void;
};

const DEFAULT_MAX_KEYS = 5_000;

/**
 * `maxKeys` is a hard cap on tracked keys. When full, expired buckets are dropped
 * first; if the map is still full the oldest bucket (Map insertion order) is
 * evicted, so memory stays bounded even under a flood of unique keys.
 */
export function createRateLimiter(opts: { windowMs: number; max: number; maxKeys?: number }): RateLimiter {
  const maxKeys = opts.maxKeys ?? DEFAULT_MAX_KEYS;
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    allow(key, now = Date.now()) {
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        if (!entry && hits.size >= maxKeys) {
          for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
          while (hits.size >= maxKeys) hits.delete(hits.keys().next().value as string);
        }
        // Expired entry being replaced: re-insert so it moves to the newest position.
        hits.delete(key);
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
