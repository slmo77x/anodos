import { describe, expect, it, vi } from 'vitest';
import {
  buildFixtureSubmissions,
  CodeforcesClient,
  createFixtureFetch,
  deriveSolvedProblems,
  normalizeCfContestSubmissions,
  normalizeCfSubmissions,
  normalizeProblemCatalog,
  FIXTURE_CATALOG_PROBLEMS,
  FIXTURE_CATALOG_STATS,
} from './index.js';

describe('@anodos/codeforces client, rate limiting & deduplication', () => {
  it('enforces conservative >= 2100ms spacing between distinct upstream requests', async () => {
    let virtualNow = 10_000;
    const sleeps: number[] = [];
    const client = new CodeforcesClient({
      minIntervalMs: 2100,
      nowFn: () => virtualNow,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        virtualNow += ms;
      },
      fetchFn: createFixtureFetch(1763500000),
    });

    await client.getUserInfo(['alex_cp']);
    await client.getUserRating('alex_cp');
    await client.getContestList(false);

    expect(sleeps).toEqual([2100, 2100]);
  });

  it('deduplicates concurrent in-flight calls to the exact same endpoint', async () => {
    const spyFetch = vi.fn(createFixtureFetch(1763500000));
    const client = new CodeforcesClient({
      minIntervalMs: 0,
      fetchFn: spyFetch as unknown as typeof fetch,
    });

    const results = await Promise.all([
      client.getUserInfo(['alex_cp']),
      client.getUserInfo(['alex_cp']),
      client.getUserInfo(['alex_cp']),
      client.getUserInfo(['alex_cp']),
    ]);

    expect(spyFetch).toHaveBeenCalledTimes(1);
    expect(results[0]?.[0]?.handle).toBe('alex_cp');
    expect(results[3]?.[0]?.rating).toBe(1685);
  });

  it('retries transient HTTP 429 / Call limit exceeded with exponential backoff', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const flakyFetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ status: 'FAILED', comment: 'Call limit exceeded' }), { status: 200 });
      }
      if (calls === 2) {
        return new Response('Too Many Requests', { status: 429 });
      }
      return new Response(JSON.stringify({ status: 'OK', result: [{ handle: 'alex_cp', rating: 1685 }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const client = new CodeforcesClient({
      minIntervalMs: 0,
      maxRetries: 3,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      fetchFn: flakyFetch,
    });

    const users = await client.getUserInfo(['alex_cp']);
    expect(calls).toBe(3);
    expect(sleeps.length).toBe(2);
    expect(users[0]?.handle).toBe('alex_cp');
  });

  it('throws CF_HANDLE_NOT_FOUND immediately without retrying unknown handles', async () => {
    const spyFetch = vi.fn(createFixtureFetch(1763500000));
    const client = new CodeforcesClient({
      minIntervalMs: 0,
      maxRetries: 3,
      fetchFn: spyFetch as unknown as typeof fetch,
    });

    await expect(client.getUserInfo(['nonexistent_user_xyz'])).rejects.toMatchObject({
      code: 'CF_HANDLE_NOT_FOUND',
      status: 404,
    });
    expect(spyFetch).toHaveBeenCalledTimes(1);
  });

  it('deduplicates unique solved problems accurately, separates attempts, and detects upsolves', () => {
    const raw = buildFixtureSubmissions('alex_cp', 1763500000);
    const normalized = normalizeCfSubmissions(raw);
    const ratedContests = new Set([1850, 1872, 1900, 1920, 1955, 1980]);
    const solved = deriveSolvedProblems(normalized, ratedContests);

    // 17 total submissions:
    // - 1900-A has 2 ACs -> counted ONCE!
    // - 1900-C has 1 WA then 1 AC in PRACTICE for rated contest 1900 -> 1 unique solve, attemptsBeforeAc=1, isUpsolve=true
    // - 2000-E & 2000-F have WA only -> NOT in solved list!
    // - 2080-A is unrated with empty tags -> handled cleanly!
    expect(normalized.length).toBe(17);
    expect(solved.length).toBe(12);

    const p1900A = solved.find((s) => s.problemKey === '1900-A');
    expect(p1900A?.totalAttempts).toBe(2);
    expect(p1900A?.attemptsBeforeAc).toBe(0);

    const p1900C = solved.find((s) => s.problemKey === '1900-C');
    expect(p1900C?.attemptsBeforeAc).toBe(1);
    expect(p1900C?.isUpsolve).toBe(true);

    const pUnrated = solved.find((s) => s.problemKey === '2080-A');
    expect(pUnrated?.problemRating).toBeNull();
    expect(pUnrated?.tags).toEqual([]);

    expect(solved.find((s) => s.problemKey === '2000-E')).toBeUndefined();
  });

  it('normalizes problem catalog with solved counts', () => {
    const catalog = normalizeProblemCatalog(FIXTURE_CATALOG_PROBLEMS, FIXTURE_CATALOG_STATS);
    expect(catalog.length).toBe(FIXTURE_CATALOG_PROBLEMS.length);
    expect(catalog[0]?.problemKey).toBe('1900-A');
    expect(catalog[0]?.solvedCount).toBeGreaterThan(0);
  });

  it('fetches contest.status and normalizes contest submission timing while stripping 2147483647 practice sentinels', async () => {
    const client = new CodeforcesClient({
      minIntervalMs: 0,
      fetchFn: createFixtureFetch(1763500000),
    });

    const raw = await client.getContestStatus(1980, { handle: 'alex_cp', from: 1, count: 50 });
    const normalized = normalizeCfContestSubmissions(raw);
    expect(normalized.length).toBeGreaterThanOrEqual(2);

    const official = normalized.find((s) => s.participantType === 'CONTESTANT');
    const practice = normalized.find((s) => s.participantType === 'PRACTICE');
    expect(official).toBeDefined();
    expect(official?.relativeTimeSeconds).toBeGreaterThan(0);
    expect(official?.passedTestCount).toBe(24);
    expect(official?.timeConsumedMillis).toBe(46);
    expect(practice).toBeDefined();
    expect(practice?.relativeTimeSeconds).toBeNull();
  });
});
