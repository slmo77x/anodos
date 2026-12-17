import type { QueryClient } from '@tanstack/react-query';

interface SnapshotStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function createQueryCachePersistence(
  storage: SnapshotStorage,
  key: string,
  persistablePrefixes: ReadonlySet<string>,
  revisionSuffixes: Readonly<Record<string, number>> = {},
) {
  let generation = 0;
  let pendingWrites = Promise.resolve();
  const cancelTimers = new Set<() => void>();

  const revisionCount = (queryKey: readonly unknown[]) => {
    const revisions = revisionSuffixes[String(queryKey[0])] ?? 0;
    return revisions > 0 && queryKey.length > revisions + 1 &&
      queryKey.slice(-revisions).every(value => typeof value === 'number') ? revisions : 0;
  };

  const scope = (queryKey: readonly unknown[]) => {
    const revisions = revisionCount(queryKey);
    return JSON.stringify(revisions ? queryKey.slice(0,-revisions) : queryKey);
  };

  const enqueue = (write: () => Promise<void>) => {
    const operation = pendingWrites.then(write);
    pendingWrites = operation.catch(() => {});
    return operation;
  };

  const clear = () => {
    generation++;
    cancelTimers.forEach((cancel) => cancel());
    return enqueue(() => storage.removeItem(key));
  };

  async function hydrate(client: QueryClient) {
    const started = generation;
    try {
      const raw = await storage.getItem(key);
      if (started !== generation || !raw) return;
      const entries: Array<{ key: unknown[]; data: unknown; updatedAt: number }> = JSON.parse(raw);
      if (!Array.isArray(entries)) return;
      const latest = new Map<string, typeof entries[number]>();
      for (const entry of entries) {
        if (!Array.isArray(entry?.key) || !persistablePrefixes.has(String(entry.key[0])) || entry.data === undefined) continue;
        const scopeKey = scope(entry.key);
        if (!latest.has(scopeKey) || latest.get(scopeKey)!.updatedAt < entry.updatedAt) latest.set(scopeKey,entry);
      }
      for (const entry of latest.values()) {
        // The revision counters are process-local and start at zero after a restart.
        const revisions = revisionCount(entry.key);
        const bootKey = revisions ? [...entry.key.slice(0,-revisions), ...Array<number>(revisions).fill(0)] : entry.key;
        if ((client.getQueryState(bootKey)?.dataUpdatedAt ?? 0) <= entry.updatedAt) {
          client.setQueryData(bootKey, entry.data, { updatedAt: entry.updatedAt });
        }
      }
    } catch {
      // A corrupt snapshot should never prevent the local database from loading.
    }
  }

  function subscribe(client: QueryClient) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    cancelTimers.add(cancel);
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success' ||
          !persistablePrefixes.has(String(event.query.queryKey[0]))) return;
      cancel();
      const started = generation;
      timer = setTimeout(() => {
        timer = null;
        void enqueue(async () => {
          if (started !== generation) return;
          const cache = client.getQueryCache();
          const latest = new Set<string>();
          const snapshot = cache.getAll()
            .filter((query) => query.state.status === 'success' && persistablePrefixes.has(String(query.queryKey[0])))
            .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
            .filter(query => {
              const scopeKey = scope(query.queryKey);
              if (!latest.has(scopeKey)) { latest.add(scopeKey); return true; }
              if (query.getObserversCount() === 0 && query.state.fetchStatus === 'idle') cache.remove(query);
              return false;
            })
            .slice(0, 20)
            .map(({ queryKey, state }) => ({ key: queryKey, data: state.data, updatedAt: state.dataUpdatedAt }));
          await storage.setItem(key, JSON.stringify(snapshot));
        }).catch(() => {});
      }, 800);
    });
    return () => {
      unsubscribe();
      cancel();
      cancelTimers.delete(cancel);
    };
  }

  return { clear, hydrate, subscribe };
}
