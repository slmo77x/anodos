/** Reuse a pending or completed initialization. A failure makes the next retry start fresh. */
export function createStartupTask<T>(initialize: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= Promise.resolve().then(initialize).catch(error => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
}

export function watchStartup<T>(task: Promise<T>, timeoutMs: number, handlers: {
  ready: (result: T) => void;
  error: (kind: 'failed' | 'slow') => void;
}) {
  let active = true;
  const timer = setTimeout(() => { if (active) handlers.error('slow'); }, timeoutMs);
  void task.then(result => {
    clearTimeout(timer);
    if (active) handlers.ready(result);
  }, () => {
    clearTimeout(timer);
    if (active) handlers.error('failed');
  });
  return () => { active = false; clearTimeout(timer); };
}

/** Optional startup work can fail or hang without withholding the local interface. */
export async function readStartupPreference<T>(read: () => Promise<T>, fallback: T, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(read).catch(() => fallback),
      new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
