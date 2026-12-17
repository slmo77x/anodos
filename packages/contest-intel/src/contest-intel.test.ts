import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { CatalogProblem, CfRatingChangeRecord, CfUserProfile } from '@anodos/shared';
import { CodeforcesClient, type CfApiStandingsResult, type CfApiSubmission } from '@anodos/codeforces';
import {
  AnodosLocalRepository,
  type SqlExecutor,
  type SqlParam,
  type SqlRunResult,
} from '@anodos/local-core';
import {
  analyzeContestPerformance,
  applyContestOutcomesToMasteries,
  buildFocusedTrainingPlan,
  computeContestImprovementTrend,
  ContestIntelStore,
  ContestIntelSync,
  mineCrossContestPatterns,
  rankContestUpsolves,
  wipeContestData,
  type ContestAnalysis,
  type ContestMetaRecord,
  type ContestProblemMeta,
  type ContestSubmissionEvent,
} from './index.js';

function createMemorySqliteExecutor(): { sql: SqlExecutor; close: () => void } {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  let spSeq = 0;
  const sql: SqlExecutor = {
    async exec(stmt: string): Promise<void> {
      db.exec(stmt);
    },
    async run(stmt: string, params: SqlParam[] = []): Promise<SqlRunResult> {
      const info = db.prepare(stmt).run(...params);
      return { changes: info.changes };
    },
    async get<T = Record<string, unknown>>(stmt: string, params: SqlParam[] = []): Promise<T | null> {
      const row = db.prepare(stmt).get(...params);
      return (row as T | undefined) ?? null;
    },
    async all<T = Record<string, unknown>>(stmt: string, params: SqlParam[] = []): Promise<T[]> {
      return db.prepare(stmt).all(...params) as T[];
    },
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      const sp = `sp_${++spSeq}`;
      db.exec(`SAVEPOINT ${sp}`);
      try {
        const res = await fn();
        db.exec(`RELEASE SAVEPOINT ${sp}`);
        return res;
      } catch (err) {
        try {
          db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          db.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {}
        throw err;
      }
    },
  };
  return { sql, close: () => db.close() };
}

function makeProblem(
  contestId: number,
  index: string,
  rating: number | null,
  tags: string[],
): ContestProblemMeta {
  return {
    contestId,
    problemIndex: index,
    problemKey: `${contestId}-${index}`,
    name: `Problem ${contestId}${index}`,
    problemRating: rating,
    tags,
    points: 1000,
  };
}

function makeSub(
  id: number,
  contestId: number,
  index: string,
  verdict: string,
  opts: {
    relSec?: number | null;
    createSec?: number;
    pType?: string;
    rating?: number | null;
    tags?: string[];
  } = {},
): ContestSubmissionEvent {
  return {
    cfSubmissionId: id,
    contestId,
    problemIndex: index,
    problemKey: `${contestId}-${index}`,
    problemName: `Problem ${contestId}${index}`,
    problemRating: opts.rating ?? null,
    tags: opts.tags ?? [],
    verdict,
    programmingLanguage: 'GNU C++20',
    creationTimeSeconds: opts.createSec ?? 1_720_000_000 + (opts.relSec ?? 600),
    relativeTimeSeconds: opts.relSec !== undefined ? opts.relSec : 600,
    participantType: opts.pType ?? 'CONTESTANT',
    passedTestCount: verdict === 'OK' ? 25 : 4,
    timeConsumedMillis: 62,
    memoryConsumedBytes: 8_192_000,
  };
}

const BASE_CONTEST: ContestMetaRecord = {
  contestId: 2010,
  name: 'Codeforces Round 970 (Div. 2)',
  type: 'CF',
  phase: 'FINISHED',
  durationSeconds: 7200,
  startTimeSeconds: 1_720_000_000,
  updatedAt: '2026-11-20T00:00:00.000Z',
};

describe('ANODOS Contest Intelligence — Comprehensive Quality Gate Suite', () => {
  it('1. analyzes a completed rated contest accurately and separates user rating from problem difficulty rating', () => {
    const problems = [
      makeProblem(2010, 'A', 900, ['greedy']),
      makeProblem(2010, 'B', 1300, ['math']),
      makeProblem(2010, 'C', 1600, ['graphs', 'dfs and similar']),
      makeProblem(2010, 'D', 1900, ['dp']),
    ];
    const submissions = [
      makeSub(1, 2010, 'A', 'OK', { relSec: 420, rating: 900, tags: ['greedy'] }),
      makeSub(2, 2010, 'B', 'WRONG_ANSWER', { relSec: 1200, rating: 1300, tags: ['math'] }),
      makeSub(3, 2010, 'B', 'OK', { relSec: 1850, rating: 1300, tags: ['math'] }),
      makeSub(4, 2010, 'C', 'WRONG_ANSWER', { relSec: 3600, rating: 1600, tags: ['graphs'] }),
      makeSub(5, 2010, 'C', 'TIME_LIMIT_EXCEEDED', { relSec: 5900, rating: 1600, tags: ['graphs'] }),
      makeSub(6, 2010, 'C', 'WRONG_ANSWER', { relSec: 6500, rating: 1600, tags: ['graphs'] }),
    ];
    const ratingChange: CfRatingChangeRecord = {
      contestId: 2010,
      contestName: BASE_CONTEST.name,
      rank: 612,
      ratingUpdateTimeSeconds: 1_720_009_000,
      oldRating: 1550,
      newRating: 1618,
    };

    const res = analyzeContestPerformance({
      handle: 'alex_cp',
      contest: BASE_CONTEST,
      problems,
      submissions,
      ratingChange,
      standingsAvailable: true,
      nowSec: 1_730_000_000,
    });

    expect(res.analysisState).toBe('ready');
    expect(res.isPreliminary).toBe(false);
    expect(res.participationType).toBe('official');
    expect(res.rated).toBe(true);
    expect(res.rank).toBe(612);
    expect(res.rankReliability).toBe('official');
    expect(res.oldUserRating).toBe(1550);
    expect(res.newUserRating).toBe(1618);
    expect(res.userRatingDelta).toBe(68);
    expect(res.solvedCount).toBe(2);
    expect(res.attemptedUnsolvedCount).toBe(1);
    expect(res.unattemptedCount).toBe(1);
    expect(res.difficultyComparison.preContestUserRating).toBe(1550);
    expect(res.difficultyComparison.avgSolvedDifficulty).toBe(1100);
    expect(res.difficultyComparison.avgFailedDifficulty).toBe(1600);

    // Verify expected solve prob on problem C (1600) used PRE-contest rating (1550), NOT post-contest (1618)
    const probC = res.problems.find((p) => p.problemIndex === 'C')!;
    const expectedFromPre = 1 / (1 + Math.pow(10, (1600 - 1550) / 400));
    expect(probC.expectedSolveProb).toBeCloseTo(expectedFromPre, 3);
    expect(probC.status).toBe('attempted');
    expect(probC.contestAttempts).toBe(3);

    // Verify error taxonomy detected WA, TLE, multi-attempt unsolved, and late time pressure
    const codes = new Set(res.errorSignals.map((s) => s.code));
    expect(codes.has('wrong_answer_pattern')).toBe(true);
    expect(codes.has('tle_pattern')).toBe(true);
    expect(codes.has('unsolved_multi_attempt')).toBe(true);
    expect(codes.has('time_pressure_signal')).toBe(true);
    for (const sig of res.errorSignals) {
      expect(sig.telemetryDisclaimerEn).toContain('not from source code');
      expect(sig.telemetryDisclaimerAr).toContain('دون فحص الشيفرة');
    }
  });

  it('2. marks contests with PENDING_SYSTEM_TEST or TESTING verdicts as preliminary pending', () => {
    const pendingContest: ContestMetaRecord = {
      ...BASE_CONTEST,
      contestId: 2099,
      phase: 'PENDING_SYSTEM_TEST',
      startTimeSeconds: 1_760_000_000,
    };
    const res = analyzeContestPerformance({
      handle: 'alex_cp',
      contest: pendingContest,
      problems: [makeProblem(2099, 'A', null, [])],
      submissions: [makeSub(10, 2099, 'A', 'TESTING', { relSec: 500 })],
      standingsAvailable: true,
      nowSec: 1_760_010_000,
    });

    expect(res.analysisState).toBe('pending');
    expect(res.isPreliminary).toBe(true);
    expect(res.hasPendingVerdicts).toBe(true);
    expect(res.hasMissingProblemRatings).toBe(true);
    expect(res.hasMissingProblemTags).toBe(true);
    expect(res.missingDataNotesEn.length).toBeGreaterThanOrEqual(3);
    expect(res.missingDataNotesAr.length).toBeGreaterThanOrEqual(3);
  });

  it('distinguishes a recorded attempt at contest start from an unknown attempt time', () => {
    const analysis = analyzeContestPerformance({
      handle: 'alex_cp',
      contest: { ...BASE_CONTEST, startTimeSeconds: null },
      problems: [makeProblem(2010, 'A', 900, ['greedy'])],
      submissions: [
        makeSub(50, 2010, 'A', 'WRONG_ANSWER', { relSec: 0 }),
        makeSub(51, 2010, 'A', 'OK', { relSec: null }),
      ],
      standingsAvailable: true,
      nowSec: 1_735_000_000,
    });
    expect(analysis.timeline).toMatchObject([
      { relativeTimeSeconds: 0, timingKnown: true },
      { relativeTimeSeconds: 0, timingKnown: false },
    ]);
  });

  it('3 & 4. handles missing problem ratings and missing tags cleanly without NaN or fabricated topics', () => {
    const res = analyzeContestPerformance({
      handle: 'alex_cp',
      contest: BASE_CONTEST,
      problems: [
        makeProblem(2010, 'A', null, []),
        makeProblem(2010, 'B', null, []),
      ],
      submissions: [
        makeSub(20, 2010, 'A', 'OK', { relSec: 300 }),
        makeSub(21, 2010, 'B', 'RUNTIME_ERROR', { relSec: 900 }),
      ],
      standingsAvailable: true,
      nowSec: 1_735_000_000, // >14d settled
    });

    expect(res.analysisState).toBe('ready');
    expect(res.hasMissingProblemRatings).toBe(true);
    expect(res.hasMissingProblemTags).toBe(true);
    expect(res.difficultyComparison.avgSolvedDifficulty).toBeNull();
    expect(res.difficultyComparison.expectedSolves).toBeNull();
    expect(res.topicBreakdown).toEqual([]);
    expect(res.problems[0]!.relativeBand).toBe('unrated');
    expect(res.errorSignals.some((s) => s.code === 'runtime_error_pattern')).toBe(true);
  });

  it('5 & 6. handles 0-solve rounds and multi-attempt MLE/CE/RE failures cleanly', () => {
    const res = analyzeContestPerformance({
      handle: 'struggler',
      contest: BASE_CONTEST,
      problems: [
        makeProblem(2010, 'A', 1200, ['dp']),
        makeProblem(2010, 'B', 1500, ['graphs']),
      ],
      submissions: [
        makeSub(30, 2010, 'A', 'COMPILATION_ERROR', { relSec: 300, rating: 1200, tags: ['dp'] }),
        makeSub(31, 2010, 'A', 'MEMORY_LIMIT_EXCEEDED', { relSec: 900, rating: 1200, tags: ['dp'] }),
        makeSub(32, 2010, 'A', 'WRONG_ANSWER', { relSec: 1500, rating: 1200, tags: ['dp'] }),
      ],
      standingsAvailable: true,
      preContestUserRatingFallback: 1450,
      nowSec: 1_735_000_000,
    });

    expect(res.solvedCount).toBe(0);
    expect(res.attemptedUnsolvedCount).toBe(1);
    expect(res.unattemptedCount).toBe(1);
    const codes = new Set(res.errorSignals.map((s) => s.code));
    expect(codes.has('compilation_error_pattern')).toBe(true);
    expect(codes.has('mle_pattern')).toBe(true);
    expect(codes.has('unsolved_multi_attempt')).toBe(true);
    expect(codes.has('difficulty_mismatch')).toBe(true);
  });

  it('7 & 8. separates VIRTUAL participation and strictly keeps post-contest PRACTICE as upsolving (never official performance)', () => {
    // 7. Virtual participation
    const virtualRes = analyzeContestPerformance({
      handle: 'alex_cp',
      contest: BASE_CONTEST,
      problems: [
        makeProblem(2010, 'A', 1000, ['greedy']),
        makeProblem(2010, 'B', 1400, ['dp']),
      ],
      submissions: [
        makeSub(40, 2010, 'A', 'OK', { relSec: 600, pType: 'VIRTUAL', rating: 1000, tags: ['greedy'] }),
        makeSub(41, 2010, 'B', 'WRONG_ANSWER', { relSec: 2400, pType: 'VIRTUAL', rating: 1400, tags: ['dp'] }),
        // Post-virtual PRACTICE upsolve on B!
        makeSub(42, 2010, 'B', 'OK', { relSec: null, createSec: 1_725_000_000, pType: 'PRACTICE', rating: 1400, tags: ['dp'] }),
      ],
      standingsAvailable: false,
      nowSec: 1_735_000_000,
    });

    expect(virtualRes.participationType).toBe('virtual');
    expect(virtualRes.rated).toBe(false);
    expect(virtualRes.solvedCount).toBe(1); // ONLY A was solved during virtual!
    expect(virtualRes.attemptedUnsolvedCount).toBe(1); // B was attempted-unsolved during virtual
    expect(virtualRes.upsolvedAfterCount).toBe(1); // B was upsolved in practice!
    expect(virtualRes.totalContestSubmissions).toBe(2); // Practice submission NOT counted in contest submissions
    const probB = virtualRes.problems.find((p) => p.problemIndex === 'B')!;
    expect(probB.status).toBe('attempted');
    expect(probB.upsolvedAfterContest).toBe(true);
    expect(probB.practiceAttemptsAfter).toBe(1);
  });

  it('keeps the public schedule when older standings are enriched or the connection fails', async () => {
    const { sql, close } = createMemorySqliteExecutor();
    try {
      let now = 1_760_000_000_000;
      let online = true;
      const store = new ContestIntelStore(sql);
      const client = new CodeforcesClient({ maxRetries: 0, minIntervalMs: 0, fetchFn: async () => {
        if (!online) return new Response(null, { status: 503 });
        return Response.json({ status: 'OK', result: [{
          id: 4000, name: 'Live round', type: 'CF', phase: 'CODING',
          startTimeSeconds: now / 1_000 - 10, durationSeconds: 7200,
        }] });
      } });
      const sync = new ContestIntelSync({ store, cfClient: client, nowFn: () => now });
      const schedule = await sync.refreshPublicSchedule();
      expect(schedule?.contests.map(({ id }) => id)).toEqual([4000]);
      await store.upsertContestMetaList([{
        contestId: 2050, name: 'Past round', type: 'CF', phase: 'FINISHED',
        startTimeSeconds: (now / 1_000) - 100_000, durationSeconds: 7200, updatedAt: new Date(now).toISOString(),
      }]);
      expect((await store.getContestMeta(2050))?.phase).toBe('FINISHED');
      expect(await store.getPublicSchedule()).toEqual(schedule);
      online = false;
      now += 3_600_000;
      expect(await sync.refreshPublicSchedule()).toEqual(schedule);
    } finally {
      close();
    }
  });

  it('9 & 10. transitions PENDING -> UPDATED in-place with zero duplicates in SQLite and handles unavailable CF API gracefully', async () => {
    const { sql, close } = createMemorySqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();
      const store = new ContestIntelStore(sql);
      await store.init();

      const profile: CfUserProfile = {
        handle: 'alex_cp',
        handleLower: 'alex_cp',
        avatar: null,
        titlePhoto: null,
        rating: 1600,
        maxRating: 1650,
        rank: 'expert',
        maxRank: 'expert',
        contribution: 0,
        friendOfCount: 0,
        organization: null,
        country: null,
        city: null,
        registrationTimeSeconds: 1_650_000_000,
        lastOnlineTimeSeconds: 1_760_000_000,
        lastSyncedAt: '2026-11-20T00:00:00.000Z',
        syncStatus: 'fresh',
      };
      await repo.saveCfProfile(profile);
      await repo.replaceRatingHistory('alex_cp', [
        {
          contestId: 2050,
          contestName: 'Codeforces Round 990 (Div. 2)',
          rank: 500,
          ratingUpdateTimeSeconds: 1_760_007_200,
          oldRating: 1550,
          newRating: 1600,
        },
      ]);

      let pass = 1;
      let forceFailApi = false;

      const fetchFn: typeof fetch = async (input) => {
        if (forceFailApi) {
          return new Response(JSON.stringify({ status: 'FAILED', comment: 'Standings private or unavailable' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        const url = new URL(String(input));
        if (url.pathname.endsWith('/contest.list')) {
          return new Response(
            JSON.stringify({
              status: 'OK',
              result: [
                {
                  id: 2050,
                  name: 'Codeforces Round 990 (Div. 2)',
                  type: 'CF',
                  phase: pass === 1 ? 'PENDING_SYSTEM_TEST' : 'FINISHED',
                  durationSeconds: 7200,
                  startTimeSeconds: 1_760_000_000,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.pathname.endsWith('/contest.standings')) {
          const standings: CfApiStandingsResult = {
            contest: {
              id: 2050,
              name: 'Codeforces Round 990 (Div. 2)',
              type: 'CF',
              phase: pass === 1 ? 'PENDING_SYSTEM_TEST' : 'FINISHED',
              durationSeconds: 7200,
              startTimeSeconds: 1_760_000_000,
            },
            problems: [
              {
                contestId: 2050,
                index: 'A',
                name: 'Warmup',
                rating: pass === 1 ? undefined : 1000,
                tags: pass === 1 ? [] : ['greedy'],
              },
              {
                contestId: 2050,
                index: 'B',
                name: 'Graph Trek',
                rating: pass === 1 ? undefined : 1600,
                tags: pass === 1 ? [] : ['graphs'],
              },
            ],
            rows: [
              {
                party: { contestId: 2050, participantType: 'CONTESTANT', members: [{ handle: 'alex_cp' }] },
                rank: 500,
                points: 1,
                penalty: 20,
                problemResults: [
                  { points: 1, rejectedAttemptCount: 0, type: 'FINAL', bestSubmissionTimeSeconds: 600 },
                  { points: 0, rejectedAttemptCount: 2, type: 'FINAL' },
                ],
              },
            ],
          };
          return new Response(JSON.stringify({ status: 'OK', result: standings }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.pathname.endsWith('/contest.status')) {
          const subs: CfApiSubmission[] = [
            {
              id: 7001,
              contestId: 2050,
              creationTimeSeconds: 1_760_000_600,
              relativeTimeSeconds: 600,
              problem: { contestId: 2050, index: 'A', name: 'Warmup', rating: pass === 1 ? undefined : 1000, tags: pass === 1 ? [] : ['greedy'] },
              author: { contestId: 2050, participantType: 'CONTESTANT', members: [{ handle: 'alex_cp' }] },
              programmingLanguage: 'C++20',
              verdict: pass === 1 ? 'TESTING' : 'OK',
            },
            {
              id: 7002,
              contestId: 2050,
              creationTimeSeconds: 1_760_002_400,
              relativeTimeSeconds: 2400,
              problem: { contestId: 2050, index: 'B', name: 'Graph Trek', rating: pass === 1 ? undefined : 1600, tags: pass === 1 ? [] : ['graphs'] },
              author: { contestId: 2050, participantType: 'CONTESTANT', members: [{ handle: 'alex_cp' }] },
              programmingLanguage: 'C++20',
              verdict: 'WRONG_ANSWER',
            },
          ];
          return new Response(JSON.stringify({ status: 'OK', result: subs }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ status: 'FAILED' }), { status: 404 });
      };

      const cfClient = new CodeforcesClient({ baseUrl: 'https://mock.cf/api', minIntervalMs: 0, maxRetries: 0, fetchFn });
      const sync = new ContestIntelSync({ store, cfClient, nowFn: () => 1_760_020_000_000 });

      // Pass 1: Contest still PENDING_SYSTEM_TEST + TESTING verdict + missing ratings/tags
      await sync.syncContests(repo, 'alex_cp', { forceRefreshContestIds: [2050] });
      const v1 = await store.getContestAnalysis('alex_cp', 2050);
      expect(v1?.analysisState).toBe('pending');
      expect(v1?.isPreliminary).toBe(true);
      expect(v1?.analysisVersion).toBe(2); // local baseline was v1 -> remote enrichment bumped v2

      // Pass 2: Contest finished, verdict resolved to OK, ratings & tags published -> UPDATED in place!
      pass = 2;
      await sync.syncContests(repo, 'alex_cp', { forceRefreshContestIds: [2050] });
      const v2 = await store.getContestAnalysis('alex_cp', 2050);
      expect(v2?.analysisState).toBe('updated');
      expect(v2?.isPreliminary).toBe(false);
      expect(v2?.analysisVersion).toBe(3);
      expect(v2?.solvedCount).toBe(1);
      expect(v2?.problems.find((p) => p.problemIndex === 'B')?.problemRating).toBe(1600);

      // Verify no duplicate rows in SQLite!
      const rowCount = await sql.get<{ c: number }>('SELECT COUNT(*) as c FROM contest_analyses WHERE handle_lower = ? AND contest_id = ?', ['alex_cp', 2050]);
      expect(rowCount?.c).toBe(1);

      // Pass 3: Codeforces API unavailable -> preserves existing analysis and schedules exponential backoff
      forceFailApi = true;
      const failSummary = await sync.syncContests(repo, 'alex_cp', { forceRefreshContestIds: [2050] });
      expect(failSummary.failed).toBe(1);
      const preserved = await store.getContestAnalysis('alex_cp', 2050);
      expect(preserved?.solvedCount).toBe(1);
      const fState = await store.getFetchState('alex_cp', 2050);
      expect(fState?.failureCount).toBe(1);
      expect(fState?.standingsAvailable).toBe(false);
      expect((fState?.nextRetryAtMs ?? 0)).toBeGreaterThan(1_760_020_000_000);

      await wipeContestData(sql, 'alex_cp');
      const afterWipe = await store.listContestAnalyses('alex_cp');
      expect(afterWipe.length).toBe(0);
    } finally {
      close();
    }
  });

  it('11, 12 & 13. prevents unsupported claims, prevents future temporal leakage, integrates with @anodos/ml, builds Focused Training Plan, and tracks improvement', () => {
    const buildRound = (
      contestId: number,
      startSec: number,
      oldR: number,
      newR: number,
      graphSolved: boolean,
      extraSolved: number,
    ): ContestAnalysis => {
      const problems: ContestProblemMeta[] = [
        makeProblem(contestId, 'A', 1000, ['greedy']),
        makeProblem(contestId, 'B', 1400, ['implementation']),
        makeProblem(contestId, 'C', oldR + 50, ['graphs']), // medium relative band
        makeProblem(contestId, 'D', oldR + 100, ['graphs', 'shortest paths']), // medium relative band
      ];
      const subs: ContestSubmissionEvent[] = [
        makeSub(contestId * 100 + 1, contestId, 'A', 'OK', { relSec: 300, createSec: startSec + 300, rating: 1000, tags: ['greedy'] }),
      ];
      if (extraSolved >= 2) {
        subs.push(makeSub(contestId * 100 + 2, contestId, 'B', 'OK', { relSec: 900, createSec: startSec + 900, rating: 1400, tags: ['implementation'] }));
      }
      if (graphSolved) {
        subs.push(makeSub(contestId * 100 + 3, contestId, 'C', 'OK', { relSec: 2100, createSec: startSec + 2100, rating: oldR + 50, tags: ['graphs'] }));
        subs.push(makeSub(contestId * 100 + 4, contestId, 'D', 'OK', { relSec: 3800, createSec: startSec + 3800, rating: oldR + 100, tags: ['graphs', 'shortest paths'] }));
      } else {
        subs.push(makeSub(contestId * 100 + 3, contestId, 'C', 'WRONG_ANSWER', { relSec: 2200, createSec: startSec + 2200, rating: oldR + 50, tags: ['graphs'] }));
        subs.push(makeSub(contestId * 100 + 4, contestId, 'C', 'WRONG_ANSWER', { relSec: 3400, createSec: startSec + 3400, rating: oldR + 50, tags: ['graphs'] }));
        subs.push(makeSub(contestId * 100 + 5, contestId, 'D', 'TIME_LIMIT_EXCEEDED', { relSec: 5000, createSec: startSec + 5000, rating: oldR + 100, tags: ['graphs', 'shortest paths'] }));
      }
      return analyzeContestPerformance({
        handle: 'alex_cp',
        contest: {
          contestId,
          name: `Round #${contestId}`,
          type: 'CF',
          phase: 'FINISHED',
          durationSeconds: 7200,
          startTimeSeconds: startSec,
          updatedAt: new Date((startSec + 8000) * 1000).toISOString(),
        },
        problems,
        submissions: subs,
        ratingChange: {
          contestId,
          contestName: `Round #${contestId}`,
          rank: 600,
          ratingUpdateTimeSeconds: startSec + 7500,
          oldRating: oldR,
          newRating: newR,
        },
        standingsAvailable: true,
        nowSec: 1_760_000_000,
      });
    };

    const t0 = 1_700_000_000;
    const round1 = buildRound(1901, t0 + 86400 * 1, 1500, 1490, false, 1);
    const round2 = buildRound(1902, t0 + 86400 * 10, 1490, 1480, false, 1);

    // 11. Insufficient data (only 2 contests): MUST NOT emit supported weakness claim!
    const insufficientReport = mineCrossContestPatterns([round1, round2], {
      handle: 'alex_cp',
      cutoffTimeSeconds: t0 + 86400 * 15,
      currentUserRating: 1480,
    });
    expect(insufficientReport.supportedWeaknesses).toEqual([]);
    expect(insufficientReport.insufficientDataNoticeEn).not.toBeNull();
    expect(insufficientReport.insufficientDataNoticeAr).not.toBeNull();

    // Add rounds 3 & 4 with repeated Graphs failures
    const round3 = buildRound(1903, t0 + 86400 * 20, 1480, 1475, false, 2);
    const round4 = buildRound(1904, t0 + 86400 * 30, 1475, 1470, false, 2);

    // TEMPORAL LEAKAGE PROOF: analyzing at cutoff = day 15 with rounds 1..4 MUST yield identical result to only passing rounds 1..2!
    const causalCheck = mineCrossContestPatterns([round1, round2, round3, round4], {
      handle: 'alex_cp',
      cutoffTimeSeconds: t0 + 86400 * 15,
      currentUserRating: 1480,
    });
    expect(causalCheck.contestsAnalyzed).toBe(2);
    expect(causalCheck.supportedWeaknesses).toEqual([]);

    // Now at cutoff = day 35, Graphs medium-difficulty weakness IS statistically supported!
    const fullReport = mineCrossContestPatterns([round1, round2, round3, round4], {
      handle: 'alex_cp',
      cutoffTimeSeconds: t0 + 86400 * 35,
      currentUserRating: 1470,
    });
    const graphFinding = fullReport.supportedWeaknesses.find((w) => w.topic === 'graphs');
    expect(graphFinding).toBeDefined();
    expect(graphFinding!.sufficiency).toBe('supported');
    expect(graphFinding!.confidence).toBeGreaterThan(0.5);
    expect(graphFinding!.messageEn).toContain('medium-difficulty Graphs');
    expect(graphFinding!.messageAr).toContain('الرسوم البيانية');

    // ML Mastery Bridge: Graphs mastery drops relative to prior, Greedy rises!
    const masteryOut = applyContestOutcomesToMasteries({
      handle: 'alex_cp',
      analyses: [round1, round2, round3, round4],
      priorRating: 1500,
      cutoffTimeSeconds: t0 + 86400 * 35,
    });
    expect(masteryOut.deltasByTopic.graphs).toBeLessThan(0);
    expect(masteryOut.deltasByTopic.greedy).toBeGreaterThanOrEqual(0);

    // Upsolve Recommendations exclude solved problems and prioritize attempted Graphs problems
    const solvedSet = new Set(['1901-A', '1902-A', '1903-A', '1903-B', '1904-A', '1904-B']);
    const upsolves = rankContestUpsolves({
      analyses: [round1, round2, round3, round4],
      solvedKeys: solvedSet,
      userRating: 1470,
      weakTopics: ['graphs'],
      limit: 5,
    });
    expect(upsolves.length).toBeGreaterThan(0);
    expect(upsolves.every((u) => !solvedSet.has(u.problemKey))).toBe(true);
    expect(upsolves[0]!.tags).toContain('graphs');

    // Focused Training Plan ("Start Focused Training") blends upsolves + local catalog in topic
    const catalog: CatalogProblem[] = [
      { problemKey: '2100-C', contestId: 2100, problemIndex: 'C', name: 'Bridge Path', rating: 1500, tags: ['graphs'], solvedCount: 5000 },
      { problemKey: '2101-D', contestId: 2101, problemIndex: 'D', name: 'Shortest Cycle', rating: 1600, tags: ['graphs', 'bfs'], solvedCount: 4100 },
      { problemKey: '2102-C', contestId: 2102, problemIndex: 'C', name: 'Directed Components', rating: 1500, tags: ['graphs'], solvedCount: 3800 },
    ];
    const plan = buildFocusedTrainingPlan({
      topic: 'graphs',
      finding: graphFinding,
      analyses: [round1, round2, round3, round4],
      catalog,
      solvedKeys: solvedSet,
      userRating: 1470,
      itemCount: 6,
    });
    expect(plan.items.length).toBe(6);
    expect(plan.items.some((i) => i.itemType === 'upsolve')).toBe(true);
    expect(plan.items.every((i) => !solvedSet.has(i.problemKey))).toBe(true);
    expect(plan.summaryNoteAr).toContain('الرسوم البيانية');

    // 13. Improvement trend after user recovers in rounds 5 & 6 (solving Graphs cleanly!)
    const round5 = buildRound(1905, t0 + 86400 * 40, 1470, 1545, true, 2);
    const round6 = buildRound(1906, t0 + 86400 * 50, 1545, 1620, true, 2);
    const trend = computeContestImprovementTrend([round1, round2, round3, round4, round5, round6], t0 + 86400 * 60);
    expect(trend.hasEnoughContests).toBe(true);
    expect(trend.solvesDelta).toBeGreaterThan(0);
    const graphTrend = trend.topicTrends.find((t) => t.topic === 'graphs');
    expect(graphTrend?.direction).toBe('improving');
    expect(graphTrend!.deltaPct).toBeGreaterThan(30);
  });
});
