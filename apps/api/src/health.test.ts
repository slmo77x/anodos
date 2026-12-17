import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createApp } from './app.js';
import { createSqliteD1Database } from './lib/sqlite-d1-adapter.js';
import type { Env } from './env.js';

describe('ANODOS API Foundation & D1 Migrations', () => {
  it('applies all SQL migrations cleanly and serves healthy /api/v1/health response', async () => {
    const dbHandle = createSqliteD1Database(':memory:');
    dbHandle.applyMigrations(path.resolve(__dirname, '../migrations'));

    const app = createApp();
    const env: Env = {
      DB: dbHandle.d1,
      APP_ENV: 'test',
      API_PUBLIC_URL: 'http://localhost:8787',
      MOBILE_APP_SCHEME: 'anodos',
      CF_OIDC_ISSUER: 'https://codeforces.com',
      CF_API_BASE_URL: 'https://codeforces.com/api',
    };

    const res = await app.request('/api/v1/health', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      database: { connected: boolean; seededAchievements: number };
      oidcConfigured: boolean;
    };
    expect(body.status).toBe('ok');
    expect(body.database.connected).toBe(true);
    expect(body.database.seededAchievements).toBe(28);
    expect(body.oidcConfigured).toBe(false);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-request-id')).toBeTruthy();

    dbHandle.close();
  });

  it('enforces D1 per-IP rate limiting on auth endpoints with 429 and Retry-After', async () => {
    const dbHandle = createSqliteD1Database(':memory:');
    dbHandle.applyMigrations(path.resolve(__dirname, '../migrations'));

    const app = createApp();
    const env: Env = {
      DB: dbHandle.d1,
      APP_ENV: 'staging',
      API_PUBLIC_URL: 'https://staging.anodos.test',
      MOBILE_APP_SCHEME: 'anodos',
      CF_OIDC_ISSUER: 'https://codeforces.com',
      CF_API_BASE_URL: 'https://codeforces.com/api',
      SESSION_SIGNING_SECRET: 'test-staging-signing-secret-32-bytes-minimum',
    };

    const headers = { 'cf-connecting-ip': '203.0.113.42' };
    for (let i = 0; i < 25; i += 1) {
      const r = await app.request('/api/v1/auth/me', { headers }, env);
      expect(r.status).toBe(401);
    }

    const blocked = await app.request('/api/v1/auth/me', { headers }, env);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
    expect(blocked.headers.get('x-ratelimit-remaining')).toBe('0');
    const errBody = (await blocked.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('RATE_LIMITED');

    // Separate client IP remains unaffected
    const otherIp = await app.request('/api/v1/auth/me', { headers: { 'cf-connecting-ip': '198.51.100.7' } }, env);
    expect(otherIp.status).toBe(401);

    dbHandle.close();
  });
});
