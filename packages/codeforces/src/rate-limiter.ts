/**
 * Conservative Centralized Rate Limiter & In-Flight Request Deduplicator.
 * Respects Codeforces documented rate limit: at most 1 request per 2 seconds.
 * Defaults to 2100ms spacing for conservative safety headroom.
 */

export interface ExternalRateGate {
  /**
   * Reserves the next available upstream request slot and returns how many ms to wait before firing.
   */
  acquireSlot(minIntervalMs: number): Promise<number>;
}

export interface RateLimiterOptions {
  minIntervalMs?: number;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  externalGate?: ExternalRateGate;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ConservativeRateLimiter {
  private readonly minIntervalMs: number;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly externalGate?: ExternalRateGate;
  private nextAllowedAtMs = 0;
  private queueChain: Promise<void> = Promise.resolve();
  private inFlight = new Map<string, Promise<unknown>>();

  constructor(options: RateLimiterOptions = {}) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 2100);
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.externalGate = options.externalGate;
  }

  /**
   * Executes an upstream request under both in-flight deduplication and strict rate-limit queuing.
   */
  public schedule<T>(dedupeKey: string, task: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(dedupeKey) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }

    const promise = new Promise<T>((resolve, reject) => {
      this.queueChain = this.queueChain
        .then(async () => {
          let waitMs = 0;
          if (this.externalGate) {
            waitMs = await this.externalGate.acquireSlot(this.minIntervalMs);
          } else {
            const now = this.nowFn();
            if (this.nextAllowedAtMs > now) {
              waitMs = this.nextAllowedAtMs - now;
            }
            this.nextAllowedAtMs = Math.max(now, this.nextAllowedAtMs) + this.minIntervalMs;
          }

          if (waitMs > 0) {
            await this.sleepFn(waitMs);
          }

          return task();
        })
        .then(resolve, reject);
    }).finally(() => {
      this.inFlight.delete(dedupeKey);
    });

    this.inFlight.set(dedupeKey, promise);
    return promise;
  }

  public getInFlightCount(): number {
    return this.inFlight.size;
  }
}
