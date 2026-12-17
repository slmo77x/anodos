import { describe, expect, it } from 'vitest';
import {
  CodeforcesClient,
  FIXTURE_CATALOG_PROBLEMS,
  FIXTURE_RATING_HISTORY,
  FIXTURE_USERS,
  createFixtureFetch,
  type CfApiSubmission,
} from '@anodos/codeforces';
import { AnodosLocalRepository, LocalSyncService, SqliteRateGate } from './index.js';
import { createTestSqliteExecutor } from './local-core.test.js';

function makeSubmission(id: number, key: string, verdict: string | undefined, ts: number): CfApiSubmission {
  const [c, idx] = key.split('-');
  return {
    id,
    contestId: Number(c),
    creationTimeSeconds: ts,
    problem: { contestId: Number(c), index: idx ?? 'A', name: `Problem ${key}`, rating: 1300, tags: ['dp', 'greedy'] },
    author: { participantType: 'PRACTICE', members: [{ handle: 'alex_cp' }] },
    programmingLanguage: 'C++20',
    verdict,
  };
}

describe('Phase R2 — Resumable Direct CF Sync, Pending Verdicts, Rate Gate & 3-Tier Fallback', () => {
  it('enforces persistent SQLite rate gate, resumes interrupted backfill cleanly without duplicates, and re-checks TESTING verdicts', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      let virtualClockMs = 1_750_000_000_000;
      const sleeps: number[] = [];
      const sleepFn = async (ms: number) => {
        sleeps.push(ms);
        virtualClockMs += ms;
      };

      const nowSec = Math.floor(virtualClockMs / 1000);
      // 5 submissions total across 3 pages (pageSize=2). Page 2 fails on first sync attempt to verify resumable checkpoint!
      let statusPage2FailedOnce = false;
      let pendingResolved = false;

      const allSubs = (): CfApiSubmission[] => [
        makeSubmission(505, '2000-E', pendingResolved ? 'OK' : 'TESTING', nowSec - 10),
        makeSubmission(504, '2000-D', 'OK', nowSec - 100),
        makeSubmission(503, '2000-C', 'OK', nowSec - 200),
        makeSubmission(502, '2000-B', 'WRONG_ANSWER', nowSec - 300),
        makeSubmission(501, '2000-A', 'OK', nowSec - 400),
      ];

      const fetchFn: typeof fetch = async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/user.info')) {
          return new Response(JSON.stringify({ status: 'OK', result: [FIXTURE_USERS.alex_cp] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.pathname.endsWith('/user.rating')) {
          return new Response(JSON.stringify({ status: 'OK', result: FIXTURE_RATING_HISTORY.alex_cp }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.pathname.endsWith('/user.status')) {
          const from = Number(url.searchParams.get('from') ?? '1');
          const count = Number(url.searchParams.get('count') ?? '50');
          if (from === 3 && !statusPage2FailedOnce) {
            statusPage2FailedOnce = true;
            return new Response('Service Unavailable', { status: 503 });
          }
          const slice = allSubs().slice(from - 1, from - 1 + count);
          return new Response(JSON.stringify({ status: 'OK', result: slice }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      };

      const cfClient = new CodeforcesClient({
        minIntervalMs: 2100,
        maxRetries: 0,
        fetchFn,
        sleepFn,
        nowFn: () => virtualClockMs,
        externalGate: new SqliteRateGate(repo, () => virtualClockMs),
      });

      const syncService = new LocalSyncService({
        repo,
        cfClient,
        nowFn: () => virtualClockMs,
        sleepFn,
      });

      // Attempt 1: Page 1 commits 2 submissions (505 TESTING, 504 OK), Page 2 hits HTTP 503 -> graceful stale fallback preserving checkpoint!
      const attempt1 = await syncService.syncHandle('alex_cp', { backfillPageSize: 2, force: true });
      expect(attempt1.staleFallback).toBe(true);
      expect(attempt1.source).toBe('cache');
      const stateAfterFail = await repo.getSyncState('alex_cp');
      expect(stateAfterFail.backfillComplete).toBe(false);
      expect(stateAfterFail.backfillNextFrom).toBe(3);
      expect(stateAfterFail.pendingSubmissionIds).toContain(505);
      // Verify 2100ms SQLite rate gate enforced spacing across profile -> rating -> status calls
      expect(sleeps.some((s) => s >= 2100)).toBe(true);

      // Attempt 2: Resumes cleanly at from=3, completes pages 2 & 3 without duplicating page 1!
      const attempt2 = await syncService.syncHandle('alex_cp', { backfillPageSize: 2, force: true });
      expect(attempt2.ok).toBe(true);
      expect(attempt2.source).toBe('direct');
      expect(attempt2.backfillComplete).toBe(true);
      expect((await repo.getSubmissions('alex_cp')).length).toBe(5);
      expect(attempt2.pendingVerdictsTracked).toBe(1);

      // Now submission 505 finishes judging (TESTING -> OK): incremental sync re-checks & promotes it!
      pendingResolved = true;
      const attempt3 = await syncService.syncHandle('alex_cp', { incrementalPageSize: 2, force: true });
      expect(attempt3.ok).toBe(true);
      expect(attempt3.pendingVerdictsTracked).toBe(0);
      const solved = await repo.getSolvedProblems('alex_cp');
      expect(solved.some((s) => s.problemKey === '2000-E')).toBe(true);
      expect((await repo.getSubmissions('alex_cp')).length).toBe(5); // Zero duplicates!
    } finally {
      close();
    }
  });

  it('falls back cleanly to Tier-2 Relay on direct HTTP 403/WAF block, and Tier-3 Offline SQLite snapshot when both fail', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      // Direct CF returns HTTP 403 Cloudflare WAF HTML challenge
      const blockedDirectFetch: typeof fetch = async () =>
        new Response('<html>Just a moment...</html>', {
          status: 403,
          headers: { 'content-type': 'text/html' },
        });

      let relayOnline = true;
      const relayFetch: typeof fetch = async (input) => {
        if (!relayOnline) throw new Error('Network unreachable');
        const url = String(input);
        if (url.endsWith('/api/v1/cf/profile/alex_cp')) {
          return new Response(
            JSON.stringify({
              profile: {
                handle: 'alex_cp',
                handleLower: 'alex_cp',
                avatar: null,
                titlePhoto: null,
                rating: 1685,
                maxRating: 1742,
                rank: 'expert',
                maxRank: 'expert',
                contribution: 18,
                friendOfCount: 42,
                organization: 'NTUA',
                country: 'Greece',
                city: 'Athens',
                registrationTimeSeconds: 1672531200,
                lastOnlineTimeSeconds: 1763500000,
                lastSyncedAt: new Date().toISOString(),
                syncStatus: 'fresh',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/rating')) {
          return new Response(JSON.stringify({ items: FIXTURE_RATING_HISTORY.alex_cp }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/submissions')) {
          return new Response(JSON.stringify({ items: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      };

      const cfClient = new CodeforcesClient({ minIntervalMs: 0, maxRetries: 0, fetchFn: blockedDirectFetch });
      const syncService = new LocalSyncService({
        repo,
        cfClient,
        relayBaseUrl: 'https://relay.anodos.test',
        relayFetchFn: relayFetch,
      });

      // Tier 2 Relay succeeds transparently when direct is WAF-blocked
      const relayRes = await syncService.syncHandle('alex_cp', { force: true });
      expect(relayRes.ok).toBe(true);
      expect(relayRes.source).toBe('relay');
      expect(relayRes.backfillComplete).toBe(false);
      expect((await repo.getCfProfile('alex_cp'))?.rating).toBe(1685);

      // Tier 3 Offline: Both direct & relay fail -> serves cached SQLite profile cleanly without crashing
      relayOnline = false;
      const offlineRes = await syncService.syncHandle('alex_cp', { force: true });
      expect(offlineRes.ok).toBe(false);
      expect(offlineRes.staleFallback).toBe(true);
      expect(offlineRes.source).toBe('cache');
      expect((await repo.getCfProfile('alex_cp'))?.rating).toBe(1685);
    } finally {
      close();
    }
  });

  it('syncs Codeforces problem catalog directly into indexed local SQLite and respects TTL cache', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();
      let calls = 0;
      const baseFixture = createFixtureFetch(Math.floor(Date.now() / 1000));
      const countingFetch: typeof fetch = async (input, init) => {
        calls += 1;
        return baseFixture(input, init);
      };

      const cfClient = new CodeforcesClient({ minIntervalMs: 0, maxRetries: 0, fetchFn: countingFetch });
      const syncService = new LocalSyncService({ repo, cfClient });

      const first = await syncService.syncCatalog();
      expect(first.ok).toBe(true);
      expect(first.source).toBe('direct');
      expect(first.count).toBe(FIXTURE_CATALOG_PROBLEMS.length);
      expect(calls).toBe(1);

      // Subsequent call inside 48h TTL returns cache with 0 network calls
      const second = await syncService.syncCatalog();
      expect(second.source).toBe('cache');
      expect(calls).toBe(1);
    } finally {
      close();
    }
  });

  it('waits for a cancelled refresh before changing local data and blocks new refreshes during the change', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      let markRequestStarted!: () => void;
      const requestStarted = new Promise<void>((resolve) => { markRequestStarted = resolve; });
      let releaseResponse!: () => void;
      const responseBlocked = new Promise<void>((resolve) => { releaseResponse = resolve; });
      const fixture = createFixtureFetch(Math.floor(Date.now() / 1000));
      const cfClient = new CodeforcesClient({
        minIntervalMs: 0,
        maxRetries: 0,
        fetchFn: async (input, init) => {
          markRequestStarted();
          await responseBlocked;
          if (init?.signal?.aborted) throw init.signal.reason;
          return fixture(input, init);
        },
      });
      const sync = new LocalSyncService({ repo, cfClient });
      const refresh = Promise.allSettled([sync.syncHandle('alex_cp', { force: true })]);
      await requestStarted;
      sync.cancelSync('alex_cp');
      let changed = false;

      const maintenance = sync.runWithoutSync(async () => {
        changed = true;
        await expect(sync.syncHandle('alex_cp', { force: true })).rejects.toThrow('Local maintenance');
      });
      await Promise.resolve();
      expect(changed).toBe(false);
      releaseResponse();
      await maintenance;
      await refresh;
      expect(changed).toBe(true);
      expect(await repo.getCfProfile('alex_cp')).toBeNull();
      await expect(sync.syncHandle('alex_cp', { force: true })).resolves.toMatchObject({ ok: true });
    } finally {
      close();
    }
  });
});

it('keeps ratings on an empty response and imports an out-of-order submission only once',async()=>{
  const {sql,close}=createTestSqliteExecutor();
  try {
    const repo=new AnodosLocalRepository(sql);
    await repo.init();
    let delayed=false;
    const mock=createFixtureFetch(1700000300);
    const fetchFn:typeof fetch=async(input,init)=>{
      const url = new URL(String(input));
      const ok=(result:unknown)=>new Response(JSON.stringify({status:'OK',result}),{headers:{'content-type':'application/json'}});
      if(delayed && url.pathname.endsWith('user.rating')) return ok([]);
      if(url.pathname.endsWith('user.status')) return ok([
        makeSubmission(703,'3000-C','OK',1700000300),
        ...(delayed ? [makeSubmission(702,'3000-B','OK',1700000200)] : []),
        makeSubmission(701,'3000-A','OK',1700000100)
      ]);
      return mock(input,init);
    };
    const cfClient=new CodeforcesClient({minIntervalMs:0,maxRetries:0,fetchFn});
    const service=new LocalSyncService({repo,cfClient});
    await service.syncHandle('alex_cp',{force:true});
    const prior=await repo.getRatingHistory('alex_cp');
    expect(prior.length).toBeGreaterThan(0);
    delayed=true;
    expect((await service.syncHandle('alex_cp',{force:true})).newSubmissionsCount).toBe(1);
    expect((await service.syncHandle('alex_cp',{force:true})).newSubmissionsCount).toBe(0);
    expect(await repo.getRatingHistory('alex_cp')).toEqual(prior);
    expect(await repo.getSolvedProblems('alex_cp')).toHaveLength(3);
    expect((await repo.buildFreshness('alex_cp')).isStale).toBe(true);
  } finally {close()}
});
