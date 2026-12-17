import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch, FIXTURE_CATALOG_PROBLEMS } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import { createUserSession, upsertVerifiedCodeforcesUser } from '../../apps/api/src/services/auth.js';
import { verifyChallengeState } from '../../apps/api/src/routes/arena.js';
import type { Env } from '../../apps/api/src/env.js';

describe('Server-Authoritative Arena 1v1 Lifecycle & Verified Codeforces Scoring', () => {
  it('completes invite -> accept -> live Codeforces solve verification -> deadline finalization -> rematch & blocks non-participants', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    const anchorSec = Math.floor(Date.now() / 1000);
    const dynamicSubmissionsByHandle: Record<string, Array<{
      id: number;
      contestId: number;
      creationTimeSeconds: number;
      problem: (typeof FIXTURE_CATALOG_PROBLEMS)[number];
      author: { members: Array<{ handle: string }>; participantType: string };
      programmingLanguage: string;
      verdict: string;
    }>> = { alex_cp: [], maya_dev: [] };

    const baseFetch = createFixtureFetch(anchorSec);
    const customFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname.endsWith('/user.status')) {
        const h = (url.searchParams.get('handle') ?? '').toLowerCase();
        const baseRes = await baseFetch(input, init);
        const json = (await baseRes.json()) as { status: string; result: unknown[] };
        const extra = dynamicSubmissionsByHandle[h] ?? [];
        return new Response(JSON.stringify({ status: 'OK', result: [...extra, ...json.result] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const cfClient = new CodeforcesClient({ minIntervalMs: 0, fetchFn: customFetch });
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

    const userA = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'a', handle: 'alex_cp', rating: 1685 });
    const userB = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'b', handle: 'maya_dev', rating: 1490 });
    const userC = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'c', handle: 'newbie_zero', rating: 0 });
    const authA = { authorization: `Bearer ${(await createUserSession(db.d1, userA.id)).token}`, 'content-type': 'application/json' };
    const authB = { authorization: `Bearer ${(await createUserSession(db.d1, userB.id)).token}`, 'content-type': 'application/json' };
    const authC = { authorization: `Bearer ${(await createUserSession(db.d1, userC.id)).token}`, 'content-type': 'application/json' };

    await app.request('/api/v1/cf/profile/alex_cp', {}, env);
    await app.request('/api/v1/cf/profile/maya_dev', {}, env);

    // 1. A creates 1v1 challenge against B
    const createRes = await app.request(
      '/api/v1/arena/challenges',
      {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          opponentHandle: 'maya_dev',
          difficultyMin: 1400,
          difficultyMax: 1800,
          problemCount: 2,
          durationMinutes: 60,
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const { challenge: pendingCh } = (await createRes.json()) as {
      challenge: { id: string; status: string; problems: Array<{ problemKey: string }> };
    };
    expect(pendingCh.status).toBe('pending');
    expect(pendingCh.problems.length).toBe(2);

    // Non-participant C is blocked with 403
    const outsiderRes = await app.request(`/api/v1/arena/challenges/${pendingCh.id}`, { headers: authC }, env);
    expect(outsiderRes.status).toBe(403);

    // 2. B accepts -> server sets authoritative startedAt & endsAt
    const acceptRes = await app.request(
      `/api/v1/arena/challenges/${pendingCh.id}/respond`,
      { method: 'POST', headers: authB, body: JSON.stringify({ decision: 'accept' }) },
      env,
    );
    expect(acceptRes.status).toBe(200);
    const { challenge: activeCh } = (await acceptRes.json()) as {
      challenge: { id: string; status: string; startedAt: number; endsAt: number; problems: Array<{ problemKey: string }> };
    };
    expect(activeCh.status).toBe('active');
    expect(activeCh.endsAt - activeCh.startedAt).toBe(3600);

    // 3. Inject real Codeforces submissions:
    // - A has an OLD solve created 300s BEFORE match started -> MUST NOT COUNT!
    // - B solves Problem #1 400s AFTER match started -> MUST COUNT!
    const targetKey = activeCh.problems[0]!.problemKey;
    const targetCatalogProb = FIXTURE_CATALOG_PROBLEMS.find((p) => `${p.contestId}-${p.index}` === targetKey)!;

    dynamicSubmissionsByHandle.alex_cp!.push({
      id: 900001,
      contestId: targetCatalogProb.contestId!,
      creationTimeSeconds: activeCh.startedAt - 300, // OLD SOLVE!
      problem: targetCatalogProb,
      author: { members: [{ handle: 'alex_cp' }], participantType: 'PRACTICE' },
      programmingLanguage: 'C++20',
      verdict: 'OK',
    });

    dynamicSubmissionsByHandle.maya_dev!.push({
      id: 900002,
      contestId: targetCatalogProb.contestId!,
      creationTimeSeconds: activeCh.startedAt + 400, // VALID IN-WINDOW SOLVE!
      problem: targetCatalogProb,
      author: { members: [{ handle: 'maya_dev' }], participantType: 'PRACTICE' },
      programmingLanguage: 'C++20',
      verdict: 'OK',
    });

    // Live verify during active match
    const verifyRes = await app.request(`/api/v1/arena/challenges/${activeCh.id}/verify`, { method: 'POST', headers: authB }, env);
    expect(verifyRes.status).toBe(200);
    const { challenge: midCh } = (await verifyRes.json()) as {
      challenge: {
        status: string;
        participants: Array<{ handle: string; score: number; solvedCount: number }>;
      };
    };
    expect(midCh.status).toBe('active');
    expect(midCh.participants.find((p) => p.handle === 'alex_cp')?.solvedCount).toBe(0);
    expect(midCh.participants.find((p) => p.handle === 'maya_dev')?.solvedCount).toBe(1);

    // 4. Advance clock past deadline and verify finalization & winner storage
    const finalCh = await verifyChallengeState(db.d1, env, activeCh.id, {
      forceSync: false,
      nowSec: activeCh.endsAt + 10,
      cfClient,
    });
    expect(finalCh.status).toBe('completed');
    expect(finalCh.winnerUserId).toBe(userB.id);
    expect(finalCh.isDraw).toBe(false);

    // 5. Rematch generates new challenge excluding previous problems
    const rematchRes = await app.request(`/api/v1/arena/challenges/${activeCh.id}/rematch`, { method: 'POST', headers: authA }, env);
    expect(rematchRes.status).toBe(201);
    const { challenge: rematchCh } = (await rematchRes.json()) as {
      challenge: { id: string; rematchOfId: string; problems: Array<{ problemKey: string }> };
    };
    expect(rematchCh.rematchOfId).toBe(activeCh.id);
    for (const p of rematchCh.problems) {
      expect(activeCh.problems.map((x) => x.problemKey)).not.toContain(p.problemKey);
    }

    db.close();
  });
});
