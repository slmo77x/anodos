import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStartupTask, readStartupPreference, watchStartup } from './startup';

afterEach(() => vi.useRealTimers());

describe('startup recovery', () => {
  it('reports a database rejection and starts a new attempt on retry', async () => {
    const initialize = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce('ready');
    const start = createStartupTask(initialize);
    const ready = vi.fn();
    const error = vi.fn();
    const first = start();
    const stop = watchStartup(first, 15_000, { ready, error });
    await expect(first).rejects.toThrow('database unavailable');
    expect(error).toHaveBeenCalledWith('failed');
    expect(ready).not.toHaveBeenCalled();
    stop();
    await expect(start()).resolves.toBe('ready');
    await expect(start()).resolves.toBe('ready');
    expect(initialize).toHaveBeenCalledTimes(2);
  });

  it('reports a stall and shares the pending migration with retry', async () => {
    vi.useFakeTimers();
    let finish!: (value: string) => void;
    const initialize = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    const start = createStartupTask(initialize);
    const ready = vi.fn();
    const error = vi.fn();
    const task = start();
    const stop = watchStartup(task, 15_000, { ready, error });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(error).toHaveBeenCalledWith('slow');
    expect(ready).not.toHaveBeenCalled();
    stop();
    const retry = start();
    expect(retry).toBe(task);
    watchStartup(retry, 15_000, { ready, error });
    finish('ready');
    await retry;
    expect(ready).toHaveBeenCalledExactlyOnceWith('ready');
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('falls back when an optional native preference stalls or throws', async () => {
    vi.useFakeTimers();
    const stalled = readStartupPreference(() => new Promise<string>(() => {}), 'focus', 1_500);
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(stalled).resolves.toBe('focus');
    await expect(readStartupPreference(() => { throw new Error('native read failed'); }, 'focus', 1_500))
      .resolves.toBe('focus');
    expect(vi.getTimerCount()).toBe(0);
  });
});
