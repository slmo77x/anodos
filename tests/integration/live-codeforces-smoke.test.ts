import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import type { Env } from '../../apps/api/src/env.js';

const runLive = process.env.LIVE_CF_SMOKE === '1';

describe.skipIf(!runLive)('Live Codeforces API End-to-End Smoke Verification', () => {
  it(
    'fetches and normalizes a real public Codeforces account (tourist) respecting 2.1s spacing',
    async () => {
      const db = createSqliteD1Database(':memory:');
      db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));
      const app = createApp();
      const env: Env = {
        DB: db.d1,
        APP_ENV: 'test',
        API_PUBLIC_URL: 'http://localhost:8787',
        MOBILE_APP_SCHEME: 'anodos',
        CF_OIDC_ISSUER: 'https://codeforces.com',
        CF_API_BASE_URL: 'https://codeforces.com/api',
        CF_RATE_LIMIT_MIN_INTERVAL_MS: '2100',
      };

      const start = Date.now();
      const res = await app.request('/api/v1/cf/profile/tourist', {}, env);
      const elapsedMs = Date.now() - start;

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        profile: { handle: string; rating: number; maxRating: number; rank: string };
        summary: { uniqueSolvedCount: number; contestsParticipated: number };
        freshness: { source: string; isStale: boolean };
      };

      expect(body.profile.handle).toBe('tourist');
      expect(body.profile.rating).toBeGreaterThan(2500);
      expect(body.profile.maxRating).toBeGreaterThanOrEqual(body.profile.rating);
      expect(body.summary.uniqueSolvedCount).toBeGreaterThan(100);
      expect(body.summary.contestsParticipated).toBeGreaterThan(50);
      expect(body.freshness.source).toBe('live');
      expect(body.freshness.isStale).toBe(false);
      // 3 upstream requests (user.info, user.rating, user.status) must take >= 4000ms due to 2.1s conservative rate gate
      expect(elapsedMs).toBeGreaterThanOrEqual(4000);

      db.close();
    },
    30_000,
  );
});
