import { describe, expect, it } from 'bun:test';
import { KeyedLock } from './keyedLock';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('KeyedLock', () => {
  it('serializes tasks with the same key', async () => {
    const lock = new KeyedLock();
    const events: string[] = [];

    const first = lock.run('a', async () => {
      events.push('first:start');
      await delay(20);
      events.push('first:end');
    });
    const second = lock.run('a', async () => {
      events.push('second:start');
      await delay(1);
      events.push('second:end');
    });

    await Promise.all([first, second]);

    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  it('runs tasks with different keys concurrently', async () => {
    const lock = new KeyedLock();
    const events: string[] = [];

    const first = lock.run('a', async () => {
      events.push('a:start');
      await delay(20);
      events.push('a:end');
    });
    const second = lock.run('b', async () => {
      events.push('b:start');
      await delay(1);
      events.push('b:end');
    });

    await Promise.all([first, second]);

    expect(events).toEqual(['a:start', 'b:start', 'b:end', 'a:end']);
  });

  it('is reentrant for the same async context', async () => {
    const lock = new KeyedLock();
    const events: string[] = [];

    await lock.run('a', async () => {
      events.push('outer:start');
      await lock.run('a', async () => {
        events.push('inner');
        await delay(5);
        events.push('inner:end');
      });
      events.push('outer:end');
    });

    expect(events).toEqual(['outer:start', 'inner', 'inner:end', 'outer:end']);
  });

  it('does not deadlock when acquiring multiple keys in different orders', async () => {
    const lock = new KeyedLock();
    const events: string[] = [];

    const first = lock.run(['a', 'b'], async () => {
      events.push('first:start');
      await delay(15);
      events.push('first:end');
    });
    const second = lock.run(['b', 'a'], async () => {
      events.push('second:start');
      await delay(1);
      events.push('second:end');
    });

    await Promise.all([first, second]);

    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  it('releases the key after an error', async () => {
    const lock = new KeyedLock();

    await expect(
      lock.run('a', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    await expect(lock.run('a', async () => 'ok')).resolves.toBe('ok');
    expect(lock.size).toBe(0);
  });
});
