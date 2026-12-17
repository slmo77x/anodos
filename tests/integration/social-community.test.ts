import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import { createUserSession, upsertVerifiedCodeforcesUser } from '../../apps/api/src/services/auth.js';
import type { Env } from '../../apps/api/src/env.js';

describe('Friends, Squads, Multi-Factor Leaderboards & Authorization', () => {
  it('enforces friend request authorization, compares progress, manages squads & computes Ascent Index leaderboards', async () => {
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
    const userB = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'sub-b', handle: 'maya_dev', rating: 1490 });
    const sessA = await createUserSession(db.d1, userA.id);
    const sessB = await createUserSession(db.d1, userB.id);
    const authA = { authorization: `Bearer ${sessA.token}`, 'content-type': 'application/json' };
    const authB = { authorization: `Bearer ${sessB.token}`, 'content-type': 'application/json' };

    // Sync real fixture profiles so solved problems exist in D1
    await app.request('/api/v1/cf/profile/alex_cp', {}, env);
    await app.request('/api/v1/cf/profile/maya_dev', {}, env);

    // 1. Send friend request A -> B
    const reqRes = await app.request(
      '/api/v1/social/friends/requests',
      { method: 'POST', headers: authA, body: JSON.stringify({ targetHandle: 'maya_dev' }) },
      env,
    );
    expect(reqRes.status).toBe(201);
    const { id: reqId } = (await reqRes.json()) as { id: string };

    // Security check: Sender A CANNOT accept their own sent friend request!
    const selfAccept = await app.request(
      `/api/v1/social/friends/requests/${reqId}/respond`,
      { method: 'POST', headers: authA, body: JSON.stringify({ decision: 'accept' }) },
      env,
    );
    expect(selfAccept.status).toBe(403);

    // Receiver B accepts cleanly
    const acceptRes = await app.request(
      `/api/v1/social/friends/requests/${reqId}/respond`,
      { method: 'POST', headers: authB, body: JSON.stringify({ decision: 'accept' }) },
      env,
    );
    expect(acceptRes.status).toBe(200);

    // Side-by-side compare works now that friendship is verified
    const cmpRes = await app.request(`/api/v1/social/friends/${userB.id}/compare`, { headers: authA }, env);
    expect(cmpRes.status).toBe(200);
    const cmpBody = (await cmpRes.json()) as {
      me: { handle: string; uniqueSolved: number };
      friend: { handle: string; uniqueSolved: number };
    };
    expect(cmpBody.me.uniqueSolved).toBe(12);
    expect(cmpBody.friend.uniqueSolved).toBe(4);

    // 2. Squads: A creates squad, B joins via invite code, B CANNOT change roles (403)
    const sqRes = await app.request(
      '/api/v1/social/squads',
      {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ name: 'Ionian Climbers', visibility: 'public', weeklyGoalSolves: 20 }),
      },
      env,
    );
    expect(sqRes.status).toBe(201);
    const { squad } = (await sqRes.json()) as { squad: { id: string; inviteCode: string } };

    const joinRes = await app.request(
      '/api/v1/social/squads/join',
      { method: 'POST', headers: authB, body: JSON.stringify({ inviteCode: squad.inviteCode }) },
      env,
    );
    expect(joinRes.status).toBe(200);

    const unauthorizedRoleChange = await app.request(
      `/api/v1/social/squads/${squad.id}/members/${userA.id}`,
      { method: 'PATCH', headers: authB, body: JSON.stringify({ role: 'member' }) },
      env,
    );
    expect(unauthorizedRoleChange.status).toBe(403);

    const sqDetail = await app.request(`/api/v1/social/squads/${squad.id}`, { headers: authA }, env);
    expect(sqDetail.status).toBe(200);
    const detailBody = (await sqDetail.json()) as {
      squad: { squadWeeklySolves: number };
      leaderboard: Array<{ handle: string; ascentIndex: number }>;
    };
    expect(detailBody.leaderboard.length).toBe(2);
    expect(detailBody.leaderboard[0]?.handle).toBe('alex_cp');

    // 3. Multi-factor leaderboards (friends & divisions)
    const lbRes = await app.request('/api/v1/social/leaderboards?scope=friends', { headers: authA }, env);
    expect(lbRes.status).toBe(200);
    const lbBody = (await lbRes.json()) as { entries: Array<{ handle: string; ascentIndex: number }> };
    expect(lbBody.entries.length).toBe(2);
    expect(lbBody.entries[0]!.ascentIndex).toBeGreaterThan(lbBody.entries[1]!.ascentIndex);

    db.close();
  });
});
