import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepLocalSnapshot } from './local-query-placeholder';
import { createQueryCachePersistence } from './query-cache-persistence';

afterEach(() => vi.useRealTimers());

describe('Local query privacy', () => {
  it('does not carry a snapshot across profiles or contest IDs', () => {
    const query = { queryKey: ['contest-detail-local', 'alex_cp', 950, 1] };
    expect(keepLocalSnapshot('alex_cp', 950)('result', query)).toBe('result');
    expect(keepLocalSnapshot('maya_dev', 950)('result', query)).toBeUndefined();
    expect(keepLocalSnapshot('alex_cp', 951)('result', query)).toBeUndefined();
  });

  it('cancels unflushed writes and hydration when clearing local data', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const set = vi.fn(async () => {});
    let finishRead!: (value: string) => void;
    const store = createQueryCachePersistence({
      getItem: () => new Promise((resolve) => { finishRead = resolve; }),
      setItem: set,
      removeItem: async () => {},
    }, 'fixture', new Set(['coach']));
    const stop = store.subscribe(client);
    const reading = store.hydrate(client);
    client.setQueryData(['coach', 'alex_cp'], 'pending private fixture');
    client.clear();
    await store.clear();
    finishRead(JSON.stringify([{ key: ['coach', 'alex_cp'], data: 'old fixture', updatedAt: 1 }]));
    await reading;
    await vi.advanceTimersByTimeAsync(900);
    expect(client.getQueryData(['coach', 'alex_cp'])).toBeUndefined();
    expect(set).not.toHaveBeenCalled();
    stop();
  });

  it('orders deletion after a write that has already started', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const events: string[] = [];
    let finishWrite!: () => void;
    const store = createQueryCachePersistence({
      getItem: async () => null,
      setItem: () => new Promise((resolve) => {
        finishWrite = () => { events.push('write'); resolve(); };
      }),
      removeItem: async () => { events.push('delete'); },
    }, 'fixture', new Set(['coach']));
    const stop = store.subscribe(client);
    client.setQueryData(['coach', 'alex_cp'], 'private fixture');
    await vi.advanceTimersByTimeAsync(850);
    const cleared = store.clear();
    finishWrite();
    await cleared;
    expect(events).toEqual(['write', 'delete']);
    stop();
  });
});
