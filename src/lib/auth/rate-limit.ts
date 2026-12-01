// Minimal in-memory fixed-window limiter for login attempts (single-process, single-install app).
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

const hits = new Map<string, { count: number; resetAt: number }>();

/** Returns true if the attempt is allowed, false if the key is over the limit. */
export function allowAttempt(key: string, now = Date.now()): boolean {
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_ATTEMPTS;
}

export function resetAttempts(key: string): void {
  hits.delete(key);
}
