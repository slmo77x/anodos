import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import type { Env } from '../../apps/api/src/env.js';

describe('Dashboard, Full Analytics & Calendar Consistency', () => {
  it('returns identical unique solved & streak numbers across Dashboard, Full Analytics, Calendar, and Public Profile', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    const anchorSec = Math.floor(Date.now() / 1000);
    const cfClient = new CodeforcesClient({ minIntervalMs: 0, fetchFn: createFixtureFetch(anchorSec) });
    const app = createApp({ getCfClient: () => cfClient });
    const env: Env = {
      DB: db.d1,
      APP_ENV: 'test',
      API_PUBLIC_URL: 'http://localhost:8787',
      MOBILE_APP_SCHEME: 'anodos',
      CF_OIDC_ISSUER: 'https://codeforces.com',
      CF_API_BASE_URL: 'https://codeforces.com/api',
      CF_RATE_LIMIT_MIN_INTERVAL_MS: '0',
    };

    const tz = 'Asia/Riyadh';
    const [dashRes, fullRes, calRes, pubRes] = await Promise.all([
      app.request(`/api/v1/analytics/dashboard/alex_cp?tz=${tz}`, {}, env),
      app.request(`/api/v1/analytics/full/alex_cp?range=ALL&tz=${tz}`, {}, env),
      app.request(`/api/v1/analytics/calendar/alex_cp?tz=${tz}`, {}, env),
      app.request(`/api/v1/analytics/public-profile/alex_cp?tz=${tz}`, {}, env),
    ]);

    expect(dashRes.status).toBe(200);
    expect(fullRes.status).toBe(200);
    expect(calRes.status).toBe(200);
    expect(pubRes.status).toBe(200);

    const dash = (await dashRes.json()) as {
      dailyProgress: { currentStreak: number; longestStreak: number; activeDaysTotal: number };
      performance: { uniqueSolvedCount: number; avgSolvedDifficulty: number };
      ascentPath: { nodes: unknown[] };
    };
    const full = (await fullRes.json()) as {
      problems: { uniqueSolvedCount: number; avgSolvedDifficulty: number };
      calendar: { currentStreak: number; longestStreak: number; activeDaysTotal: number; timezone: string };
    };
    const cal = (await calRes.json()) as {
      calendar: { currentStreak: number; longestStreak: number; activeDaysTotal: number };
    };
    const pub = (await pubRes.json()) as {
      shareCardStats: { uniqueSolvedCount: number; currentStreak: number; longestStreak: number };
    };

    // Single source of truth invariant: zero contradiction across all 4 endpoints!
    expect(dash.performance.uniqueSolvedCount).toBe(12);
    expect(full.problems.uniqueSolvedCount).toBe(dash.performance.uniqueSolvedCount);
    expect(pub.shareCardStats.uniqueSolvedCount).toBe(dash.performance.uniqueSolvedCount);

    expect(full.calendar.currentStreak).toBe(dash.dailyProgress.currentStreak);
    expect(cal.calendar.currentStreak).toBe(dash.dailyProgress.currentStreak);
    expect(pub.shareCardStats.currentStreak).toBe(dash.dailyProgress.currentStreak);

    expect(full.calendar.longestStreak).toBe(dash.dailyProgress.longestStreak);
    expect(cal.calendar.longestStreak).toBe(dash.dailyProgress.longestStreak);
    expect(full.calendar.timezone).toBe(tz);
    expect(dash.ascentPath.nodes.length).toBeGreaterThan(0);

    db.close();
  });
});
