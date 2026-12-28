import { AsyncLocalStorage } from 'node:async_hooks';

type LockContext = Set<string>;

const lockContext = new AsyncLocalStorage<LockContext>();

/**
 * Внутрипроцессный мьютекс с очередью на каждый ключ.
 *
 * - Вызовы с одинаковым ключом выполняются последовательно (FIFO).
 * - Реентерабельность: повторный захват ключа из того же async-контекста не блокируется.
 * - Несколько ключей захватываются в отсортированном порядке, чтобы избежать дедлоков.
 */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(keys: string | readonly string[], fn: () => Promise<T> | T): Promise<T> {
    const sortedKeys = (Array.isArray(keys) ? [...keys] : [keys]).sort() as string[];
    const held = lockContext.getStore();
    const keysToAcquire = sortedKeys.filter((key) => !held?.has(key));

    if (keysToAcquire.length === 0) {
      return await fn();
    }

    const releases: Array<() => void> = [];
    const previousTails: Array<Promise<void>> = [];

    for (const key of keysToAcquire) {
      const tail = this.tails.get(key) ?? Promise.resolve();
      previousTails.push(tail);

      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });

      const nextTail = tail.then(() => gate);
      this.tails.set(key, nextTail);

      releases.push(() => {
        release();
        if (this.tails.get(key) === nextTail) {
          this.tails.delete(key);
        }
      });
    }

    await Promise.all(previousTails.map((tail) => tail.catch(() => undefined)));

    try {
      const context = new Set(held ?? []);
      for (const key of keysToAcquire) {
        context.add(key);
      }
      return await lockContext.run(context, fn);
    } finally {
      for (const release of releases.reverse()) {
        release();
      }
    }
  }

  /**
   * Полезно для тестов и диагностики: сколько ключей сейчас ожидает или удерживается.
   */
  get size() {
    return this.tails.size;
  }
}

export const keyedLock = new KeyedLock();

export const characterLockKey = (characterId: string) => `character:${characterId}`;
export const ownerLockKey = (owner: string) => `owner:${owner}`;

export const withCharacterLock = <T>(characterId: string, fn: () => Promise<T> | T) =>
  keyedLock.run(characterLockKey(characterId), fn);

export const withOwnerLock = <T>(owner: string, fn: () => Promise<T> | T) =>
  keyedLock.run(ownerLockKey(owner), fn);
