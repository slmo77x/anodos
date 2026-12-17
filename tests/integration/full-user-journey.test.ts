import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch, FIXTURE_CATALOG_PROBLEMS } from '@anodos/codeforces';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import { base64UrlEncode, hmacSha256Sign, sha256Base64Url } from '../../apps/api/src/lib/crypto.js';
import { createUserSession, upsertVerifiedCodeforcesUser } from '../../apps/api/src/services/auth.js';
import { verifyChallengeState } from '../../apps/api/src/routes/arena.js';
import type { Env } from '../../apps/api/src/env.js';

async function makeSignedOidcIdToken(payload: Record<string, unknown>, secret: string): Promise<string> {
  const h = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const p = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256Sign(secret, `${h}.${p}`);
  return `${h}.${p}.${base64UrlEncode(sig)}`;
}

describe('Complete End-to-End Competitive Programming User Journey', () => {
  it('executes Guest Search -> OIDC PKCE Sign In -> Dashboard -> Calendar -> Training Plan -> Practice Session -> 1v1 Arena Match -> Stored Result & Achievements', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    const anchorSec = Math.floor(Date.now() / 1000);
    const dynamicSubs: Record<string, unknown[]> = { alex_cp: [], maya_dev: [] };
    const baseCfFetch = createFixtureFetch(anchorSec);
    const cfFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname.endsWith('/user.status')) {
        const h = (url.searchParams.get('handle') ?? '').toLowerCase();
        const r = await baseCfFetch(input, init);
        const j = (await r.json()) as { status: string; result: unknown[] };
        return new Response(JSON.stringify({ status: 'OK', result: [...(dynamicSubs[h] ?? []), ...j.result] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return baseCfFetch(input, init);
    }) as typeof fetch;

    const env: Env = {
      DB: db.d1,
      APP_ENV: 'test',
      API_PUBLIC_URL: 'https://api.anodos.test',
      MOBILE_APP_SCHEME: 'anodos',
      CF_OIDC_ISSUER: 'https://codeforces.com',
      CF_OIDC_CLIENT_ID: 'anodos-e2e-client',
      CF_OIDC_CLIENT_SECRET: 'e2e_client_secret_hmac_key_32_bytes',
      CF_API_BASE_URL: 'https://codeforces.com/api',
      CF_RATE_LIMIT_MIN_INTERVAL_MS: '0',
    };

    let nonce = '';
    const oidcFetch = (async () => {
      const now = Math.floor(Date.now() / 1000);
      const idToken = await makeSignedOidcIdToken(
        {
          sub: 'e2e-sub-alex',
          iss: env.CF_OIDC_ISSUER,
          aud: env.CF_OIDC_CLIENT_ID,
          exp: now + 300,
          iat: now,
          nonce,
          handle: 'alex_cp',
          rating: 1685,
        },
        env.CF_OIDC_CLIENT_SECRET!,
      );
      return new Response(JSON.stringify({ id_token: idToken }), { status: 200 });
    }) as unknown as typeof fetch;

    const cfClient = new CodeforcesClient({ minIntervalMs: 0, fetchFn: cfFetch });
    const app = createApp({ getCfClient: () => cfClient, oidcFetchFn: oidcFetch });

    // Step 1: Guest Searches For Handle
    const guestRes = await app.request('/api/v1/cf/profile/alex_cp', {}, env);
    expect(guestRes.status).toBe(200);
    expect(((await guestRes.json()) as { profile: { handle: string } }).profile.handle).toBe('alex_cp');

    // Step 2: User Signs In via Codeforces OIDC PKCE
    const codeVerifier = 'e2e_pkce_verifier_string_with_high_entropy_1234567890';
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const startRes = await app.request(
      '/api/v1/auth/oidc/start',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ codeChallenge }) },
      env,
    );
    const { authorizationUrl, state } = (await startRes.json()) as { authorizationUrl: string; state: string };
    nonce = new URL(authorizationUrl).searchParams.get('nonce') ?? '';
    const cbRes = await app.request(
      `/api/v1/auth/oidc/callback?code=cf_e2e_code&state=${encodeURIComponent(state)}`,
      { headers: { accept: 'application/json' } },
      env,
    );
    const { ticket } = (await cbRes.json()) as { ticket: string };
    const exRes = await app.request(
      '/api/v1/auth/oidc/exchange',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket, state, codeVerifier }) },
      env,
    );
    expect(exRes.status).toBe(200);
    const { token: alexToken, user: alexUser } = (await exRes.json()) as { token: string; user: { id: string } };
    const alexAuth = { authorization: `Bearer ${alexToken}`, 'content-type': 'application/json' };

    // Step 3: Dashboard Loads
    const dashRes = await app.request('/api/v1/analytics/dashboard/alex_cp?tz=Asia/Riyadh', { headers: alexAuth }, env);
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as { performance: { uniqueSolvedCount: number }; dailyProgress: { currentStreak: number } };
    expect(dash.performance.uniqueSolvedCount).toBe(12);

    // Step 4: Calendar Displays Activity
    const calRes = await app.request('/api/v1/analytics/calendar/alex_cp?tz=Asia/Riyadh', { headers: alexAuth }, env);
    expect(calRes.status).toBe(200);
    const cal = (await calRes.json()) as { calendar: { activeDaysTotal: number; yearlyHeatmap: unknown[] } };
    expect(cal.calendar.activeDaysTotal).toBeGreaterThan(0);
    expect(cal.calendar.yearlyHeatmap.length).toBe(365);

    // Step 5: User Creates Training Goal & Weekly Training Plan
    await app.request(
      '/api/v1/training/goal',
      {
        method: 'PUT',
        headers: alexAuth,
        body: JSON.stringify({
          targetRating: 1900,
          dailyMinutes: 60,
          trainingDays: [1, 2, 3, 4, 5],
          weakTopics: ['dp', 'graphs'],
          preferredMinRating: 1400,
          preferredMaxRating: 1850,
          weeklySolveTarget: 5,
        }),
      },
      env,
    );
    const planRes = await app.request('/api/v1/training/plan/generate', { method: 'POST', headers: alexAuth }, env);
    expect(planRes.status).toBe(201);
    const { plan } = (await planRes.json()) as { plan: { items: Array<{ problemKey: string }> } };
    expect(plan.items.length).toBeGreaterThanOrEqual(4);

    // Step 6: User Starts Practice Session, Pauses, Resumes, Saves Notes, Ends
    const sessRes = await app.request(
      '/api/v1/training/sessions',
      {
        method: 'POST',
        headers: alexAuth,
        body: JSON.stringify({ targetDurationSec: 1800, problemKeys: [plan.items[0]!.problemKey] }),
      },
      env,
    );
    expect(sessRes.status).toBe(201);
    const { session } = (await sessRes.json()) as { session: { id: string } };
    expect((await app.request(`/api/v1/training/sessions/${session.id}`, { method: 'PATCH', headers: alexAuth, body: JSON.stringify({ action: 'pause' }) }, env)).status).toBe(200);
    expect((await app.request(`/api/v1/training/sessions/${session.id}`, { method: 'PATCH', headers: alexAuth, body: JSON.stringify({ action: 'resume' }) }, env)).status).toBe(200);
    expect((await app.request(`/api/v1/training/sessions/${session.id}`, { method: 'PATCH', headers: alexAuth, body: JSON.stringify({ action: 'end', notes: 'Great practice' }) }, env)).status).toBe(200);

    // Step 7: Provision opponent & User Sends 1v1 Arena Challenge
    const mayaUser = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'e2e-sub-maya', handle: 'maya_dev', rating: 1490 });
    const mayaAuth = { authorization: `Bearer ${(await createUserSession(db.d1, mayaUser.id)).token}`, 'content-type': 'application/json' };
    await app.request('/api/v1/cf/profile/maya_dev', {}, env);

    const chCreate = await app.request(
      '/api/v1/arena/challenges',
      {
        method: 'POST',
        headers: alexAuth,
        body: JSON.stringify({
          opponentHandle: 'maya_dev',
          difficultyMin: 1400,
          difficultyMax: 1800,
          problemCount: 2,
          durationMinutes: 45,
        }),
      },
      env,
    );
    expect(chCreate.status).toBe(201);
    const { challenge: chPending } = (await chCreate.json()) as { challenge: { id: string; problems: Array<{ problemKey: string }> } };

    // Step 8: Opponent Accepts Challenge
    const chAccept = await app.request(
      `/api/v1/arena/challenges/${chPending.id}/respond`,
      { method: 'POST', headers: mayaAuth, body: JSON.stringify({ decision: 'accept' }) },
      env,
    );
    expect(chAccept.status).toBe(200);
    const { challenge: chActive } = (await chAccept.json()) as { challenge: { id: string; startedAt: number; endsAt: number } };

    // Step 9: Alex submits verified AC inside match window -> Match Completes & Result Is Stored
    const probKey = chPending.problems[0]!.problemKey;
    const probObj = FIXTURE_CATALOG_PROBLEMS.find((p) => `${p.contestId}-${p.index}` === probKey)!;
    dynamicSubs.alex_cp!.push({
      id: 990001,
      contestId: probObj.contestId!,
      creationTimeSeconds: chActive.startedAt + 250,
      problem: probObj,
      author: { members: [{ handle: 'alex_cp' }], participantType: 'PRACTICE' },
      programmingLanguage: 'C++20',
      verdict: 'OK',
    });

    await app.request(`/api/v1/arena/challenges/${chActive.id}/verify`, { method: 'POST', headers: alexAuth }, env);
    const finalCh = await verifyChallengeState(db.d1, env, chActive.id, { forceSync: false, nowSec: chActive.endsAt + 1, cfClient });
    expect(finalCh.status).toBe('completed');
    expect(finalCh.winnerUserId).toBe(alexUser.id);

    // Step 10: Achievements automatically unlock Arena Victor ('social_arena_win_1') from verified DB result!
    const achRes = await app.request('/api/v1/achievements', { headers: alexAuth }, env);
    const achBody = (await achRes.json()) as { items: Array<{ code: string; unlocked: boolean }> };
    expect(achBody.items.find((a) => a.code === 'social_arena_win_1')?.unlocked).toBe(true);

    db.close();
  });
});
