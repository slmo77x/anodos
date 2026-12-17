import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import type { Env } from '../../apps/api/src/env.js';

function createTestEnv(d1: Env['DB']): Env {
  return {
    DB: d1,
    APP_ENV: 'test',
    API_PUBLIC_URL: 'http://localhost:8787',
    MOBILE_APP_SCHEME: 'anodos',
    CF_OIDC_ISSUER: 'https://codeforces.com',
    CF_API_BASE_URL: 'https://codeforces.com/api',
    CF_RATE_LIMIT_MIN_INTERVAL_MS: '0',
  };
}

describe('Real Codeforces Sync, Caching & Stale Fallback', () => {
  it('syncs profile, ratings, submissions, deduplicates solved problems, and serves cached subsequent calls', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    const spyFetch = vi.fn(createFixtureFetch(1763500000));
    const cfClient = new CodeforcesClient({ minIntervalMs: 0, fetchFn: spyFetch as unknown as typeof fetch });
    const app = createApp({ getCfClient: () => cfClient });
    const env = createTestEnv(db.d1);

    // 1. First call fetches live from Codeforces (3 calls: user.info, user.rating, user.status)
    const res1 = await app.request('/api/v1/cf/profile/alex_cp', {}, env);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      profile: { handle: string; rating: number; maxRating: number; rank: string };
      summary: { uniqueSolvedCount: number; totalSubmissions: number; contestsParticipated: number; recentRatingChange: number };
      freshness: { source: string; isStale: boolean };
    };
    expect(body1.profile.handle).toBe('alex_cp');
    expect(body1.profile.rating).toBe(1685);
    expect(body1.profile.maxRating).toBe(1742);
    expect(body1.summary.uniqueSolvedCount).toBe(12);
    expect(body1.summary.totalSubmissions).toBe(17);
    expect(body1.summary.contestsParticipated).toBe(6);
    expect(body1.summary.recentRatingChange).toBe(-57);
    expect(body1.freshness.source).toBe('live');
    expect(body1.freshness.isStale).toBe(false);
    expect(spyFetch).toHaveBeenCalledTimes(3);

    // 2. Second call within TTL serves directly from D1 cache (0 upstream CF requests!)
    const res2 = await app.request('/api/v1/cf/profile/alex_cp', {}, env);
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { freshness: { source: string; isStale: boolean } };
    expect(body2.freshness.source).toBe('cache');
    expect(spyFetch).toHaveBeenCalledTimes(3);

    // 3. Unrated beginner handle works cleanly without NaN or crashes
    const resNewbie = await app.request('/api/v1/cf/profile/newbie_zero', {}, env);
    expect(resNewbie.status).toBe(200);
    const bodyNewbie = (await resNewbie.json()) as {
      profile: { rating: number | null };
      summary: { uniqueSolvedCount: number; recentRatingChange: number | null };
    };
    expect(bodyNewbie.profile.rating).toBeNull();
    expect(bodyNewbie.summary.uniqueSolvedCount).toBe(0);
    expect(bodyNewbie.summary.recentRatingChange).toBeNull();

    // 4. Catalog sync & filtering works end-to-end
    const resCat = await app.request('/api/v1/cf/catalog?minRating=1400&maxRating=1700&tag=dp', {}, env);
    expect(resCat.status).toBe(200);
    const bodyCat = (await resCat.json()) as { total: number; items: Array<{ problemKey: string; url: string }> };
    expect(bodyCat.total).toBeGreaterThan(0);
    expect(bodyCat.items[0]?.url).toContain('https://codeforces.com/problemset/problem/');

    db.close();
  });

  it('gracefully serves stale cached snapshot with explicit warning when Codeforces API fails on refresh', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    let shouldFail = false;
    const baseFetch = createFixtureFetch(1763500000);
    const dynamicFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (shouldFail) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const cfClient = new CodeforcesClient({
      minIntervalMs: 0,
      maxRetries: 0,
      fetchFn: dynamicFetch,
    });
    const app = createApp({ getCfClient: () => cfClient });
    const env = createTestEnv(db.d1);

    // Seed cache first
    const r1 = await app.request('/api/v1/cf/profile/alex_cp', {}, env);
    expect(r1.status).toBe(200);

    // Simulate Codeforces outage during forced refresh
    shouldFail = true;
    const r2 = await app.request('/api/v1/cf/profile/alex_cp/sync', { method: 'POST' }, env);
    expect(r2.status).toBe(200);
    const body2 = (await r2.json()) as {
      profile: { handle: string; syncStatus: string };
      freshness: { isStale: boolean; source: string; warning?: string };
    };
    expect(body2.profile.handle).toBe('alex_cp');
    expect(body2.freshness.isStale).toBe(true);
    expect(body2.freshness.source).toBe('stale-fallback');
    expect(body2.freshness.warning).toBeTruthy();

    db.close();
  });
});
