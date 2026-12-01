type TTLCache<T> = {
  get(): Promise<T>;
  reset(): void;
};

/**
 * TTL-кеш поверх async-загрузчика.
 * Параллельные промахи шарят один in-flight запрос; ошибка загрузки не кешируется.
 * `reset()` во время загрузки не даёт устаревшему результату закешироваться (generation).
 */
export function createTTLCache<T>(loader: () => Promise<T>, ttlMs: number): TTLCache<T> {
  let entry: { data: T; fetchedAt: number } | null = null;
  let inflight: Promise<T> | null = null;
  let generation = 0;

  async function get(): Promise<T> {
    if (entry && Date.now() - entry.fetchedAt < ttlMs) {
      return entry.data;
    }

    if (!inflight) {
      const currentGeneration = generation;
      inflight = loader()
        .then((data) => {
          if (currentGeneration === generation) {
            entry = { data, fetchedAt: Date.now() };
          }
          return data;
        })
        .finally(() => {
          inflight = null;
        });
    }

    return inflight;
  }

  function reset(): void {
    generation += 1;
    entry = null;
  }

  return { get, reset };
}
