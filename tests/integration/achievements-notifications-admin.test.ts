import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import { createUserSession, upsertVerifiedCodeforcesUser } from '../../apps/api/src/services/auth.js';
import type { Env } from '../../apps/api/src/env.js';

describe('Idempotent Achievements, Notifications & Strict Admin RBAC', () => {
  it('evaluates and persists achievements idempotently without double-granting, and strictly isolates Admin RBAC', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    const cfClient = new CodeforcesClient({
      minIntervalMs: 0,
      fetchFn: createFixtureFetch(Math.floor(Date.now() / 1000)),
    });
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

    const standardUser = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'u-std', handle: 'alex_cp', rating: 1685 });
    const adminUser = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'u-adm', handle: 'maya_dev', rating: 1490 });
    // Elevate adminUser strictly in DB (as performed during operator bootstrap)
    db.raw.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(adminUser.id);

    const stdSession = await createUserSession(db.d1, standardUser.id);
    const adminSession = await createUserSession(db.d1, adminUser.id);
    const stdHeaders = { authorization: `Bearer ${stdSession.token}`, 'content-type': 'application/json' };
    const adminHeaders = { authorization: `Bearer ${adminSession.token}`, 'content-type': 'application/json' };

    // 1. First achievement evaluation unlocks eligible badges & creates unlock notifications
    const ach1Res = await app.request('/api/v1/achievements', { headers: stdHeaders }, env);
    expect(ach1Res.status).toBe(200);
    const ach1 = (await ach1Res.json()) as {
      unlockedCount: number;
      newlyUnlockedCodes: string[];
      totalCount: number;
    };
    expect(ach1.totalCount).toBe(28);
    expect(ach1.unlockedCount).toBeGreaterThanOrEqual(4);
    expect(ach1.newlyUnlockedCodes.length).toBe(ach1.unlockedCount);

    // 2. Second evaluation MUST NOT double-grant any already unlocked non-repeatable achievement!
    const ach2Res = await app.request('/api/v1/achievements', { headers: stdHeaders }, env);
    expect(ach2Res.status).toBe(200);
    const ach2 = (await ach2Res.json()) as { newlyUnlockedCodes: string[]; unlockedCount: number };
    expect(ach2.newlyUnlockedCodes).toEqual([]);
    expect(ach2.unlockedCount).toBe(ach1.unlockedCount);

    // 3. Notifications unread count & mark-all-read
    const notif1 = await app.request('/api/v1/notifications', { headers: stdHeaders }, env);
    expect(notif1.status).toBe(200);
    const notifBody = (await notif1.json()) as { unreadCount: number };
    expect(notifBody.unreadCount).toBe(ach1.unlockedCount);

    await app.request('/api/v1/notifications/read-all', { method: 'POST', headers: stdHeaders }, env);
    const notif2 = await app.request('/api/v1/notifications', { headers: stdHeaders }, env);
    expect(((await notif2.json()) as { unreadCount: number }).unreadCount).toBe(0);

    // 4. User submits abuse report
    const repRes = await app.request(
      '/api/v1/reports',
      {
        method: 'POST',
        headers: stdHeaders,
        body: JSON.stringify({ targetType: 'user', targetId: 'other', reason: 'spam', details: 'Spam invites' }),
      },
      env,
    );
    expect(repRes.status).toBe(201);
    const { id: reportId } = (await repRes.json()) as { id: string };

    // 5. RBAC Security Check: Standard user MUST receive 403 on ALL Admin routes!
    for (const adminPath of ['/api/v1/admin/overview', '/api/v1/admin/users', '/api/v1/admin/reports', '/api/v1/admin/audit-logs', '/api/v1/admin/config']) {
      const denied = await app.request(adminPath, { headers: stdHeaders }, env);
      expect(denied.status).toBe(403);
    }

    // 6. Admin can inspect overview, resolve report, update config, and suspend user (which immediately revokes user session!)
    const ovRes = await app.request('/api/v1/admin/overview', { headers: adminHeaders }, env);
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as { metrics: { openAbuseReports: number; totalUsers: number } };
    expect(ov.metrics.totalUsers).toBe(2);
    expect(ov.metrics.openAbuseReports).toBe(1);

    const resolveRes = await app.request(
      `/api/v1/admin/reports/${reportId}`,
      { method: 'PATCH', headers: adminHeaders, body: JSON.stringify({ status: 'resolved', resolutionNote: 'Handled' }) },
      env,
    );
    expect(resolveRes.status).toBe(200);

    const cfgRes = await app.request(
      '/api/v1/admin/config',
      { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ key: 'maintenance_mode', value: false }) },
      env,
    );
    expect(cfgRes.status).toBe(200);

    // Suspend standard user -> their existing session token MUST immediately return 401!
    const suspRes = await app.request(
      `/api/v1/admin/users/${standardUser.id}`,
      { method: 'PATCH', headers: adminHeaders, body: JSON.stringify({ status: 'suspended' }) },
      env,
    );
    expect(suspRes.status).toBe(200);

    const blockedUserReq = await app.request('/api/v1/auth/me', { headers: stdHeaders }, env);
    expect(blockedUserReq.status).toBe(401);

    // Audit log captured admin interventions
    const auditRes = await app.request('/api/v1/admin/audit-logs', { headers: adminHeaders }, env);
    const auditBody = (await auditRes.json()) as { items: Array<{ action: string }> };
    expect(auditBody.items.some((a) => a.action === 'admin.user_updated')).toBe(true);
    expect(auditBody.items.some((a) => a.action === 'admin.report_updated')).toBe(true);

    db.close();
  });
});
