import { describe, expect, it } from 'vitest';
import { createTestSqliteExecutor } from './local-core.test.js';
import { AnodosLocalRepository, LOCAL_SCHEMA_VERSION } from './index.js';
import type { CfSubmissionRecord, CfUserProfile } from '@anodos/shared';

function makeProfile(handle: string): CfUserProfile {
  return {
    handle,
    handleLower: handle.toLowerCase(),
    avatar: null,
    titlePhoto: null,
    rating: 1620,
    maxRating: 1700,
    rank: 'expert',
    maxRank: 'expert',
    contribution: 5,
    friendOfCount: 10,
    organization: null,
    country: null,
    city: null,
    registrationTimeSeconds: 1600000000,
    lastOnlineTimeSeconds: 1750000000,
    lastSyncedAt: '2026-11-20T12:00:00.000Z',
    syncStatus: 'fresh',
  };
}

describe('Phase P2 — SQLite v2 Indexes, Materialized Analytics Cache, Batched Upserts & Drilldowns', () => {
  it('applies v2 migration idempotently, caches materialized analytics, and invalidates immediately on mutation', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      const mig = await sql.get<{ v: number }>('SELECT MAX(version) as v FROM local_schema_migrations');
      expect(mig?.v).toBe(LOCAL_SCHEMA_VERSION);
      expect(LOCAL_SCHEMA_VERSION).toBeGreaterThanOrEqual(2);

      const handle = 'perf_user';
      await repo.saveCfProfile(makeProfile(handle));

      // Insert 120 submissions across multiple batches (> BATCH=40)
      const nowSec = Math.floor(Date.now() / 1000);
      const subs: CfSubmissionRecord[] = [];
      for (let i = 0; i < 120; i++) {
        subs.push({
          cfSubmissionId: 900_000 + i,
          contestId: 2000 + Math.floor(i / 6),
          problemIndex: ['A', 'B', 'C', 'D', 'E', 'F'][i % 6]!,
          problemKey: `${2000 + Math.floor(i / 6)}-${['A', 'B', 'C', 'D', 'E', 'F'][i % 6]!}`,
          problemName: `Problem ${i}`,
          problemRating: 1200 + (i % 5) * 100,
          tags: i % 2 === 0 ? ['dp', 'greedy'] : ['graphs', 'math'],
          verdict: i % 3 === 0 ? 'OK' : 'WRONG_ANSWER',
          programmingLanguage: 'C++20',
          creationTimeSeconds: nowSec - i * 3600,
          participantType: i % 4 === 0 ? 'CONTESTANT' : 'PRACTICE',
        });
      }
      const maxId = await repo.upsertSubmissions(handle, subs);
      expect(maxId).toBe(900_119);
      await repo.rebuildSolvedProblems(handle);

      // Cold dashboard populates local_analytics_cache
      const d1 = await repo.getDashboardData(handle, 'UTC');
      expect(d1?.summary.uniqueSolvedCount).toBeGreaterThan(0);

      const cacheRow = await sql.get<{ c: number }>('SELECT COUNT(*) as c FROM local_analytics_cache WHERE handle_lower = ?', [handle]);
      expect(cacheRow?.c).toBeGreaterThanOrEqual(1);

      // Second read hits cache cleanly with identical output
      const d2 = await repo.getDashboardData(handle, 'UTC');
      expect(d2?.summary.uniqueSolvedCount).toBe(d1?.summary.uniqueSolvedCount);

      // Adding a new solved submission invalidates fingerprint and recomputes immediately
      await repo.upsertSubmissions(handle, [
        {
          cfSubmissionId: 999_999,
          contestId: 2100,
          problemIndex: 'A',
          problemKey: '2100-A',
          problemName: 'Brand New Solved',
          problemRating: 1400,
          tags: ['dp'],
          verdict: 'OK',
          programmingLanguage: 'C++20',
          creationTimeSeconds: nowSec,
          participantType: 'PRACTICE',
        },
      ]);
      await repo.rebuildSolvedProblems(handle);

      const d3 = await repo.getDashboardData(handle, 'UTC');
      expect(d3?.summary.uniqueSolvedCount).toBe((d1?.summary.uniqueSolvedCount ?? 0) + 1);

      // Indexed difficulty bucket drilldown returns solved + attempted problems
      const bucket1400 = await repo.getProblemsByDifficultyBucket(handle, 1400);
      expect(bucket1400.some((p) => p.problemKey === '2100-A' && p.status === 'solved')).toBe(true);
      expect(bucket1400.some((p) => p.status === 'attempted')).toBe(true);

      // Indexed topic detail returns solved counts, verdict breakdown & error examples
      const dpDetail = await repo.getTopicDetail(handle, 'dp');
      expect(dpDetail.uniqueSolved).toBeGreaterThan(0);
      expect(dpDetail.errorExamples.length).toBeGreaterThan(0);

      // Indexed daily detail returns today's newly solved problem
      const todayIso = new Date(nowSec * 1000).toISOString().slice(0, 10);
      const dayDetail = await repo.getDailyActivityDetail(handle, todayIso, 'UTC');
      expect(dayDetail.submissionsCount).toBeGreaterThanOrEqual(1);
      expect(dayDetail.problemsWorked.some((p) => p.problemKey === '2100-A')).toBe(true);
    } finally {
      close();
    }
  });
});
