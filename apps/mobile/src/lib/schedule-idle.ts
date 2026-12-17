/**
 * Cross-platform idle/post-frame scheduler (RN 0.88+ & Web compatible).
 * Defers background syncs, catalog warmups, and non-critical ML/contest jobs
 * off the immediate navigation/render frame so taps and tab switches stay instant.
 */
export function scheduleAfterIdle(fn: () => void, delayMs = 60): { cancel: () => void } {
  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;

  const run = () => {
    if (!cancelled) fn();
  };

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(() => {
      if (!cancelled) {
        timerId = setTimeout(run, delayMs);
      }
    });
  } else {
    timerId = setTimeout(run, delayMs);
  }

  return {
    cancel() {
      cancelled = true;
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    },
  };
}
