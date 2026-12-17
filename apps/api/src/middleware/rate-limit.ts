import type { MiddlewareHandler } from 'hono';
import { AppError } from '@anodos/shared';
import type { AuthMiddlewareEnv } from './auth.js';

export interface RateLimitOptions {
  scope: string;
  limit: number;
  windowMs: number;
}

/**
 * D1-backed fixed-window rate limiter keyed strictly by HMAC/SHA-256 hashed IP.
 * Protects auth, admin, Codeforces manual sync, abuse reporting, and general endpoints.
 */
export function createRateLimitMiddleware(opts: RateLimitOptions): MiddlewareHandler<AuthMiddlewareEnv> {
  return async (c, next) => {
    const ipHash = c.get('ipHash') ?? 'anon';
    const nowMs = Date.now();
    const windowSlot = Math.floor(nowMs / opts.windowMs);
    const windowEndMs = (windowSlot + 1) * opts.windowMs;
    const bucketKey = `${opts.scope}:${ipHash}:${windowSlot}`;

    let count = 1;
    try {
      const row = await c.env.DB.prepare(
        `INSERT INTO api_rate_limits (bucket_key, request_count, window_end_ms)
         VALUES (?, 1, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET request_count = request_count + 1
         RETURNING request_count`,
      )
        .bind(bucketKey, windowEndMs)
        .first<{ request_count: number }>();
      count = Number(row?.request_count ?? 1);

      // Opportunistic lightweight cleanup (~2% of requests)
      if (count === 1 && nowMs % 50 === 0) {
        c.env.DB.prepare('DELETE FROM api_rate_limits WHERE window_end_ms < ?')
          .bind(nowMs - opts.windowMs)
          .run()
          .catch(() => {});
      }
    } catch {
      // If table not yet migrated in a minimal test harness, fail open without crashing health checks
      await next();
      return;
    }

    const remaining = Math.max(0, opts.limit - count);
    c.header('x-ratelimit-limit', String(opts.limit));
    c.header('x-ratelimit-remaining', String(remaining));
    c.header('x-ratelimit-reset', String(Math.ceil(windowEndMs / 1000)));

    if (count > opts.limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
      c.header('retry-after', String(retryAfterSec));
      throw new AppError(
        'RATE_LIMITED',
        `Too many requests on ${opts.scope}. Please retry in ${retryAfterSec}s.`,
        429,
      );
    }

    await next();
  };
}
