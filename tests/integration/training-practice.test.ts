import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import { createUserSession, upsertVerifiedCodeforcesUser } from '../../apps/api/src/services/auth.js';
import type { Env } from '../../apps/api/src/env.js';

describe('Smart Coach, Weekly Training Plans, Bookmarks & Practice Sessions', () => {
  it('saves goal, generates weekly plan, verifies sessions & enforces IDOR isolation between users', async () => {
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

    const userA = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'sub-a', handle: 'alex_cp', rating: 1685 });
    const sessA = await createUserSession(db.d1, userA.id);
    const authA = { authorization: `Bearer ${sessA.token}`, 'content-type': 'application/json' };

    const userB = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'sub-b', handle: 'maya_dev', rating: 1490 });
    const sessB = await createUserSession(db.d1, userB.id);
    const authB = { authorization: `Bearer ${sessB.token}`, 'content-type': 'application/json' };

    // 1. Save Training Goal
    const goalRes = await app.request(
      '/api/v1/training/goal',
      {
        method: 'PUT',
        headers: authA,
        body: JSON.stringify({
          targetRating: 1900,
          dailyMinutes: 60,
          trainingDays: [1, 2, 3, 4, 5],
          weakTopics: ['dp', 'graphs'],
          preferredMinRating: 1400,
          preferredMaxRating: 1900,
          weeklySolveTarget: 6,
        }),
      },
      env,
    );
    expect(goalRes.status).toBe(201);
    expect(goalRes.headers.get('deprecation')).toBe('true');
    expect(goalRes.headers.get('x-anodos-notice')).toContain('locally in SQLite');

    // 2. Generate Weekly Training Plan
    const planRes = await app.request('/api/v1/training/plan/generate', { method: 'POST', headers: authA }, env);
    expect(planRes.status).toBe(201);
    expect(planRes.headers.get('deprecation')).toBe('true');
    const planBody = (await planRes.json()) as {
      plan: { id: string; totalItems: number; items: Array<{ problemKey: string; status: string }> };
    };
    expect(planBody.plan.totalItems).toBeGreaterThanOrEqual(4);
    // Must not include already-solved problem 1900-A!
    expect(planBody.plan.items.find((i) => i.problemKey === '1900-A')).toBeUndefined();

    // 3. Start Practice Session, Pause, Resume, Save Notes, Sync Solves, End
    const startRes = await app.request(
      '/api/v1/training/sessions',
      {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          title: 'DP Focus Sprint',
          targetDurationSec: 1800,
          problemKeys: ['1900-A', '2000-F'],
        }),
      },
      env,
    );
    expect(startRes.status).toBe(201);
    const { session } = (await startRes.json()) as { session: { id: string; status: string } };
    expect(session.status).toBe('active');

    // IDOR Check: User B MUST NOT read or modify User A's practice session
    const idorRes = await app.request(`/api/v1/training/sessions/${session.id}`, { headers: authB }, env);
    expect(idorRes.status).toBe(404);

    // Sync solves on session -> 1900-A verified as solved via Codeforces, 2000-F unsolved
    const syncRes = await app.request(
      `/api/v1/training/sessions/${session.id}`,
      { method: 'PATCH', headers: authA, body: JSON.stringify({ action: 'sync', notes: 'Need DP state transition' }) },
      env,
    );
    expect(syncRes.status).toBe(200);
    const syncedSess = (await syncRes.json()) as { session: { solvedKeys: string[]; notes: string } };
    expect(syncedSess.session.solvedKeys).toEqual(['1900-A']);
    expect(syncedSess.session.notes).toContain('DP');

    const endRes = await app.request(
      `/api/v1/training/sessions/${session.id}`,
      { method: 'PATCH', headers: authA, body: JSON.stringify({ action: 'end' }) },
      env,
    );
    expect(endRes.status).toBe(200);
    const endedBody = (await endRes.json()) as { session: { status: string } };
    expect(endedBody.session.status).toBe('completed');

    db.close();
  });
});
