import http from 'node:http';
import path from 'node:path';
import { CodeforcesClient, createFixtureFetch, FIXTURE_CATALOG_PROBLEMS } from '@anodos/codeforces';
import { createApp } from '../apps/api/src/app.js';
import { createSqliteD1Database } from '../apps/api/src/lib/sqlite-d1-adapter.js';
import { createUserSession, upsertVerifiedCodeforcesUser } from '../apps/api/src/services/auth.js';
import type { Env } from '../apps/api/src/env.js';

const root = process.cwd();

async function main() {
  const db = createSqliteD1Database(':memory:');
  db.applyMigrations(path.join(root, 'apps/api/migrations'));

  let practice: {contestId:number; index:string; at:number} | undefined;
  const fixtureCfFetch = createFixtureFetch(Math.floor(Date.now() / 1000));
  const cfClient = new CodeforcesClient({
    minIntervalMs: 0,
    fetchFn: fixtureCfFetch,
  });

  const app = createApp({ getCfClient: () => cfClient });
  const env: Env = {
    DB: db.d1,
    APP_ENV: 'development',
    API_PUBLIC_URL: 'http://127.0.0.1:8787',
    MOBILE_APP_SCHEME: 'anodos',
    CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:4181,http://127.0.0.1:4182,http://localhost:4181,http://localhost:4182',
    CF_OIDC_ISSUER: 'https://codeforces.com',
    CF_API_BASE_URL: 'https://codeforces.com/api',
    CF_RATE_LIMIT_MIN_INTERVAL_MS: '0',
  };

  // Provision two verified users: alex_cp (admin) and maya_dev (standard user)
  const alex = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'e2e-alex', handle: 'alex_cp', rating: 1685 });
  db.raw.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(alex.id);
  const alexSession = await createUserSession(db.d1, alex.id, { deviceLabel: 'E2E Primary Browser' });

  const maya = await upsertVerifiedCodeforcesUser(db.d1, { sub: 'e2e-maya', handle: 'maya_dev', rating: 1490 });
  const mayaSession = await createUserSession(db.d1, maya.id, { deviceLabel: 'E2E Opponent Browser' });

  const alexAuth = { authorization: `Bearer ${alexSession.token}`, 'content-type': 'application/json' };
  const mayaAuth = { authorization: `Bearer ${mayaSession.token}`, 'content-type': 'application/json' };

  // Pre-sync profiles & problem catalog via real API routes
  await app.request('/api/v1/cf/profile/alex_cp', {}, env);
  await app.request('/api/v1/cf/profile/maya_dev', {}, env);
  await app.request('/api/v1/cf/catalog', {}, env);

  // Seed real state through actual ANODOS HTTP APIs so optional multiplayer screens exercise real DB records:
  // 1. Legacy cloud training goal & session (still preserved for backwards compat & migration)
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
        preferredMaxRating: 1800,
        weeklySolveTarget: 10,
      }),
    },
    env,
  );
  await app.request('/api/v1/training/plan/generate', { method: 'POST', headers: alexAuth }, env);
  const sessRes = await app.request(
    '/api/v1/training/sessions',
    {
      method: 'POST',
      headers: alexAuth,
      body: JSON.stringify({ title: 'DP & Graphs Timed Drill', targetDurationSec: 2700, problemKeys: ['2000-D', '2001-C'] }),
    },
    env,
  );
  const sessJson = (await sessRes.json()) as { session: { id: string } };

  // 2. Real friendship between alex_cp and maya_dev
  const frRes = await app.request(
    '/api/v1/social/friends/requests',
    { method: 'POST', headers: alexAuth, body: JSON.stringify({ targetHandle: 'maya_dev' }) },
    env,
  );
  const frJson = (await frRes.json()) as { request?: { id: string }; requestId?: string };
  const reqId = frJson.request?.id ?? frJson.requestId;
  if (reqId) {
    await app.request(
      `/api/v1/social/friends/requests/${reqId}/respond`,
      { method: 'POST', headers: mayaAuth, body: JSON.stringify({ action: 'accept' }) },
      env,
    );
  }

  // 3. Real Squad with both members
  const sqRes = await app.request(
    '/api/v1/social/squads',
    {
      method: 'POST',
      headers: alexAuth,
      body: JSON.stringify({
        name: 'Summit Climbers',
        description: 'Weekly Div2/Div1 grind squad',
        visibility: 'public',
        weeklyGoalSolves: 25,
      }),
    },
    env,
  );
  const sqJson = (await sqRes.json()) as { squad: { id: string; inviteCode: string } };
  await app.request(
    '/api/v1/social/squads/join',
    { method: 'POST', headers: mayaAuth, body: JSON.stringify({ inviteCode: sqJson.squad.inviteCode }) },
    env,
  );

  // 4. Real Active 1v1 Arena Challenge (alex_cp vs maya_dev)
  const chRes = await app.request(
    '/api/v1/arena/challenges',
    {
      method: 'POST',
      headers: alexAuth,
      body: JSON.stringify({
        opponentHandle: 'maya_dev',
        difficultyMin: 1200,
        difficultyMax: 1800,
        problemCount: 3,
        durationMinutes: 60,
      }),
    },
    env,
  );
  const chJson = (await chRes.json()) as { challenge: { id: string } };
  await app.request(
    `/api/v1/arena/challenges/${chJson.challenge.id}/respond`,
    { method: 'POST', headers: mayaAuth, body: JSON.stringify({ decision: 'accept' }) },
    env,
  );

  // 5. Evaluate achievements so real unlocks & notifications are populated
  await app.request('/api/v1/achievements?handle=alex_cp&tz=UTC', { headers: alexAuth }, env);

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
    const url = `http://127.0.0.1:8787${req.url || '/'}`;

    if(req.method==='POST' && req.url==='/__e2e/attempt') {
      const {contestId,index}=JSON.parse(body!.toString());
      practice={contestId,index,at:Math.floor(Date.now()/1000)};
      res.writeHead(204); res.end(); return;
    }

    // Deterministic direct Codeforces API mirror for Local-First browser E2E (CORS * like real CF API)
    if (req.url && req.url.startsWith('/__cf_mock/api/')) {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, OPTIONS',
        });
        res.end();
        return;
      }
      const cfEndpoint = req.url.replace('/__cf_mock/api/', 'https://codeforces.com/api/');
      if (new URL(cfEndpoint).pathname.endsWith('/contest.list')) {
        const startTimeSeconds = Math.floor(Date.now() / 1000) - 600;
        res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
        res.end(JSON.stringify({ status: 'OK', result: [{
          id: 2000, name: 'Living Spectrum QA Round', type: 'CF', phase: 'CODING',
          startTimeSeconds, durationSeconds: 7_200, frozen: false,
        }] }));
        return;
      }
      const cfRes = await fixtureCfFetch(cfEndpoint);
      let text = await cfRes.text();
      if(practice && cfEndpoint.includes('user.status') && new URL(cfEndpoint).searchParams.get('handle')?.toLowerCase()==='alex_cp') {
        const problem=FIXTURE_CATALOG_PROBLEMS.find(p=>p.contestId===practice!.contestId && p.index===practice!.index);
        if(problem){
          const payload=JSON.parse(text);
          payload.result.unshift(...['OK','WRONG_ANSWER'].map((verdict,i)=>({
            id:9000002-i,contestId:problem.contestId,problem,verdict,creationTimeSeconds:practice!.at,
            author:{members:[{handle:'alex_cp'}],participantType:'PRACTICE'},programmingLanguage:'C++20',
          })));
          text=JSON.stringify(payload);
        }
      }
      res.writeHead(cfRes.status, {
        'content-type': 'application/json; charset=utf-8',
        'access-control-allow-origin': '*',
      });
      res.end(text);
      return;
    }

    if (req.url === '/__e2e/tokens') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          adminToken: alexSession.token,
          userToken: mayaSession.token,
          sessionId: sessJson.session.id,
          squadId: sqJson.squad.id,
          challengeId: chJson.challenge.id,
        }),
      );
      return;
    }

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }

    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined,
    });

    const response = await app.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    const ab = await response.arrayBuffer();
    res.end(Buffer.from(ab));
  });

  server.listen(8787, '127.0.0.1', () => {
    console.log('E2E API server listening on http://127.0.0.1:8787');
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
