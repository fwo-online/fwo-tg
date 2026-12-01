import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createTTLCache } from './ttlCache';

describe('createTTLCache', () => {
  const spies: { mockRestore: () => void }[] = [];

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  it('loads once and serves the cached value', async () => {
    let calls = 0;
    const cache = createTTLCache(async () => {
      calls += 1;
      return { value: calls };
    }, 1000);

    const first = await cache.get();
    const second = await cache.get();

    expect(calls).toBe(1);
    expect(second).toBe(first);
  });

  it('reloads after reset', async () => {
    let calls = 0;
    const cache = createTTLCache(async () => {
      calls += 1;
      return calls;
    }, 1000);

    await cache.get();
    cache.reset();
    await cache.get();

    expect(calls).toBe(2);
  });

  it('reloads after the TTL expires', async () => {
    let calls = 0;
    const cache = createTTLCache(async () => {
      calls += 1;
      return calls;
    }, 1000);

    let now = 0;
    const nowSpy = spyOn(Date, 'now').mockImplementation(() => now);
    spies.push(nowSpy);

    await cache.get();
    now = 1001;
    await cache.get();

    expect(calls).toBe(2);
  });

  it('does not cache a rejected load and retries next time', async () => {
    let calls = 0;
    const cache = createTTLCache(async () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return 'ok';
    }, 1000);

    await expect(cache.get()).rejects.toThrow('boom');

    const value = await cache.get();

    expect(value).toBe('ok');
    expect(calls).toBe(2);
  });

  it('shares a single in-flight load between concurrent callers', async () => {
    let calls = 0;
    let resolveLoad: ((value: string) => void) | undefined;
    const loadPromise = new Promise<string>((resolve) => {
      resolveLoad = resolve;
    });
    const cache = createTTLCache(() => {
      calls += 1;
      return loadPromise;
    }, 1000);

    const first = cache.get();
    const second = cache.get();

    expect(calls).toBe(1);

    resolveLoad?.('shared');

    expect(await Promise.all([first, second])).toEqual(['shared', 'shared']);
  });
});
