type TTLCache<T> = {
  get(): Promise<T>;
  reset(): void;
};

/**
 * TTL-кеш поверх async-загрузчика.
 * Параллельные промахи шарят один in-flight запрос; ошибка загрузки не кешируется.
 */
export function createTTLCache<T>(loader: () => Promise<T>, ttlMs: number): TTLCache<T> {
  let entry: { data: T; fetchedAt: number } | null = null;
  let inflight: Promise<T> | null = null;

  async function get(): Promise<T> {
    if (entry && Date.now() - entry.fetchedAt < ttlMs) {
      return entry.data;
    }

    if (!inflight) {
      inflight = loader()
        .then((data) => {
          entry = { data, fetchedAt: Date.now() };
          return data;
        })
        .finally(() => {
          inflight = null;
        });
    }

    return inflight;
  }

  function reset(): void {
    entry = null;
  }

  return { get, reset };
}
