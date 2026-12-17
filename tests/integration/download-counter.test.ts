import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import type { Env } from '../../apps/api/src/env.js';
import { readDownloadStats } from '../../apps/api/src/lib/download-stats.js';
import { apkUrl, releaseVersion } from '../../apps/api/src/lib/release.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';

const statsUrl = '/api/v1/admin/downloads/stats';
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach(close => close()));

function fixture() {
  const db = createSqliteD1Database(':memory:');
  db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));
  cleanups.push(() => db.close());
  const env = {
    DB: db.d1, APP_ENV: 'test', RELEASE_SITE_ONLY: 'true',
    DOWNLOAD_RELEASE_BYTES: '41000000', FOUNDER_ANALYTICS_KEY: 'Q'.repeat(43),
  } as Env;
  const app = createApp();
  const founder = { Authorization: 'Basic ' + btoa('founder:' + env.FOUNDER_ANALYTICS_KEY) };
  const request = (route: string, init?: RequestInit) => app.request(route, init, env);
  return { db, request, founder, env };
}

describe('ANODOS public downloads', () => {
  it('counts repeated and concurrent GETs with one aggregate write each and a fixed redirect', async () => {
    const { db, request } = fixture();
    const responses = await Promise.all(Array.from({ length: 32 }, () =>
      request('/download?next=https://example.org', { headers: { Cookie: 'irrelevant=value', 'CF-Connecting-IP': '192.0.2.1' } })));
    responses.push(await request('/download'));
    for (const response of responses) {
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(apkUrl);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    expect(db.raw.prepare('SELECT * FROM download_requests').all()).toEqual([
      { day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), version: releaseVersion, count: 33 },
    ]);
    expect(db.raw.prepare('SELECT * FROM api_rate_limits').all()).toEqual([]);
  });

  it('does not count navigation, founder access, HEAD, wrong methods or retired installation requests', async () => {
    const { db, request, founder } = fixture();
    for (const lang of ['en', 'ar']) {
      const page = await request('/?lang=' + lang);
      const html = await page.text();
      expect(page.status).toBe(200);
      expect(html).toContain('href="/download"');
      expect(html).not.toContain('/founder');
      expect((await request('/privacy?lang=' + lang)).status).toBe(200);
    }
    expect((await request('/download', { method: 'HEAD' })).status).toBe(302);
    expect((await request('/download', { method: 'POST' })).status).toBe(405);
    expect((await request('/api/v1/installations/register', { method: 'POST' })).status).toBe(410);
    expect((await request('/api/v1/installations/current', { method: 'DELETE' })).status).toBe(410);
    expect((await request('/api/v1/admin/installations/stats')).status).toBe(410);
    expect((await request('/founder', { headers: founder })).status).toBe(200);
    expect((await request('/api/v1/health')).status).toBe(404);
    expect(db.raw.prepare('SELECT * FROM download_requests').all()).toEqual([]);
    expect(db.raw.prepare("SELECT name FROM sqlite_master WHERE name IN ('app_installations', 'installation_deletion_holds')").all()).toEqual([]);
  });

  it('protects founder HTML and JSON and produces UTC calendar totals across versions', async () => {
    const { db, request, founder } = fixture();
    for (const route of ['/founder?sign-in=1', statsUrl]) {
      for (const headers of [undefined, { Authorization: 'Basic ' + btoa('founder:wrong') }]) {
        const denied = await request(route, { headers });
        expect(denied.status).toBe(401);
        expect(denied.headers.get('cache-control')).toBe('no-store');
        expect(denied.headers.get('www-authenticate')).toContain('Basic');
      }
    }
    const seed = db.raw.prepare('INSERT INTO download_requests (day, version, count) VALUES (?, ?, ?)');
    seed.run('2026-11-01', '3.2.6', 16);
    seed.run('2026-11-02', '3.2.6', 8);
    seed.run('2026-11-25', '3.2.6', 4);
    seed.run('2026-12-01', '3.2.6', 2);
    seed.run('2026-12-01', '3.2.7', 1);
    const summary = await readDownloadStats(db.d1, new Date('2026-12-01T00:00:00Z'));
    expect(summary).toMatchObject({ total: 31, today: 3, last7: 7, last30: 15, versions: [
      { version: '3.2.7', count: 1 }, { version: '3.2.6', count: 30 },
    ] });
    expect(summary.series).toHaveLength(30);
    expect(summary.series[1]).toEqual({ day: '2026-11-03', count: 0 });
    const page = await request('/founder?lang=ar', { headers: founder });
    expect(await page.text()).toContain('lang="ar" dir="rtl"');
    const response = await request(statsUrl, { headers: founder });
    expect(await response.json()).toMatchObject({ total: 31, updatedAt: expect.any(String) });
  });

  it('keeps serving the approved redirect during D1 failure and waits for real asset metadata to activate', async () => {
    const { db, env, request } = fixture();
    db.raw.exec('DROP TABLE download_requests');
    expect((await request('/download')).headers.get('location')).toBe(apkUrl);
    env.DOWNLOAD_RELEASE_BYTES = '';
    expect((await request('/download')).status).toBe(503);
    expect(await (await request('/')).text()).not.toContain('href="/download"');
  });
});
