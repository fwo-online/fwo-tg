export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterMs: number };

export class SlidingWindowRateLimiter {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly timestamps = new Map<string, number[]>();
  private lastPrune = Number.NEGATIVE_INFINITY;

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  consume(key: string, now: number = Date.now()): RateLimitResult {
    this.prune(now);

    const cutoff = now - this.windowMs;
    const active = (this.timestamps.get(key) ?? []).filter((timestamp) => timestamp > cutoff);

    if (active.length >= this.max) {
      this.timestamps.set(key, active);
      const oldest = active[0];
      const retryAfterMs = Math.max(1, this.windowMs - (now - oldest));
      return { allowed: false, retryAfterMs };
    }

    active.push(now);
    this.timestamps.set(key, active);
    return { allowed: true };
  }

  reset(key?: string): void {
    if (key === undefined) {
      this.timestamps.clear();
      this.lastPrune = Number.NEGATIVE_INFINITY;
      return;
    }

    this.timestamps.delete(key);
  }

  private prune(now: number): void {
    if (now - this.lastPrune < this.windowMs) {
      return;
    }

    this.lastPrune = now;
    const cutoff = now - this.windowMs;

    for (const [key, timestamps] of this.timestamps) {
      const hasActive = timestamps.some((timestamp) => timestamp > cutoff);
      if (!hasActive) {
        this.timestamps.delete(key);
      }
    }
  }
}
