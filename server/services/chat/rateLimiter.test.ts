import { describe, expect, it } from 'bun:test';
import { SlidingWindowRateLimiter } from './rateLimiter';

describe('SlidingWindowRateLimiter', () => {
  it('allows up to max in window and blocks next with retryAfterMs', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);

    expect(limiter.consume('user:global', 0)).toEqual({ allowed: true });
    expect(limiter.consume('user:global', 10_000)).toEqual({ allowed: true });
    expect(limiter.consume('user:global', 20_000)).toEqual({ allowed: true });

    const blocked = limiter.consume('user:global', 30_000);
    expect(blocked).toEqual({ allowed: false, retryAfterMs: 30_000 });
  });

  it('allows again after the window passes', () => {
    const limiter = new SlidingWindowRateLimiter(2, 1_000);

    expect(limiter.consume('key', 0)).toEqual({ allowed: true });
    expect(limiter.consume('key', 500)).toEqual({ allowed: true });
    expect(limiter.consume('key', 500)).toEqual({ allowed: false, retryAfterMs: 500 });

    expect(limiter.consume('key', 1_000)).toEqual({ allowed: true });
    expect(limiter.consume('key', 1_000)).toEqual({ allowed: false, retryAfterMs: 500 });
    expect(limiter.consume('key', 1_500)).toEqual({ allowed: true });
  });

  it('tracks keys independently', () => {
    const limiter = new SlidingWindowRateLimiter(1, 1_000);

    expect(limiter.consume('a', 0)).toEqual({ allowed: true });
    expect(limiter.consume('b', 0)).toEqual({ allowed: true });
    expect(limiter.consume('a', 10).allowed).toBe(false);
    expect(limiter.consume('b', 10).allowed).toBe(false);
  });

  it('resets a single key or all keys', () => {
    const limiter = new SlidingWindowRateLimiter(1, 1_000);

    expect(limiter.consume('a', 0)).toEqual({ allowed: true });
    expect(limiter.consume('b', 0)).toEqual({ allowed: true });

    limiter.reset('a');
    expect(limiter.consume('a', 10)).toEqual({ allowed: true });
    expect(limiter.consume('b', 10).allowed).toBe(false);

    limiter.reset();
    expect(limiter.consume('b', 10)).toEqual({ allowed: true });
  });

  it('prunes stale keys without resetting active key counters', () => {
    const limiter = new SlidingWindowRateLimiter(2, 1_000);
    const internals = limiter as unknown as { timestamps: Map<string, number[]> };

    expect(limiter.consume('stale', 0)).toEqual({ allowed: true });
    expect(limiter.consume('active', 0)).toEqual({ allowed: true });
    expect(limiter.consume('active', 500)).toEqual({ allowed: true });

    // At 1200 pruning runs: stale key is dropped, active key keeps its timestamps.
    expect(limiter.consume('active', 1_200)).toEqual({ allowed: true });
    expect(internals.timestamps.has('stale')).toBe(false);
    expect(internals.timestamps.has('active')).toBe(true);

    expect(limiter.consume('active', 1_200).allowed).toBe(false);
  });
});
