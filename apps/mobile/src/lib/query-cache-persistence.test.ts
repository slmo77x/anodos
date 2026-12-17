import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createQueryCachePersistence } from './query-cache-persistence';

describe('persisted local views', () => {
  it('hydrates and retains only the newest inactive revision of a view, per account and range', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const prefix = 'analytics-local';
    const old = [prefix,'alice','month','UTC',1];
    const newest = [prefix,'alice','month','UTC',2];
    const next = [prefix,'alice','month','UTC',3];
    const differentRange = [prefix,'alice','all','UTC',1];
    const otherAccount = [prefix,'bob','month','UTC',1];
    const boot = (key: unknown[]) => [...key.slice(0,-1),0];
    try {
      const storage = {
        getItem: vi.fn(async () => JSON.stringify([old,newest,differentRange,otherAccount].map((key, index) =>
          ({key,data:{size:index+1},updatedAt:index+1})))),
        setItem: vi.fn(async (_key: string, _data: string) => {}),
        removeItem: vi.fn(async () => {}),
      };
      const cache = createQueryCachePersistence(storage,'view-cache',new Set([prefix]),{[prefix]:1});
      await cache.hydrate(client);
      expect(client.getQueryData(old)).toBeUndefined();
      expect(client.getQueryData(boot(newest))).toEqual({size:2});
      const stop = cache.subscribe(client);
      client.setQueryData(next,{size:8},{updatedAt:100});
      await vi.advanceTimersByTimeAsync(800);
      expect(client.getQueryData(boot(newest))).toBeUndefined();
      expect(client.getQueryData(boot(differentRange))).toEqual({size:3});
      expect(client.getQueryData(boot(otherAccount))).toEqual({size:4});
      const persisted = JSON.parse(storage.setItem.mock.calls[0]![1]) as Array<{key:unknown[]}>;
      expect(persisted.map(row => row.key)).toEqual([next,boot(otherAccount),boot(differentRange)]);
      stop();
    } finally {
      client.clear();
      vi.useRealTimers();
    }
  });
});
