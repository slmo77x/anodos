import { normalizeHandle } from '@anodos/shared';
import type { SqlExecutor, SqlParam } from '@anodos/local-core';
import { makePublicSchedule, type PublicContestSchedule } from './public-schedule.js';
import type {
  ContestAnalysis,
  ContestFetchState,
  ContestMetaRecord,
  ContestProblemMeta,
  ContestSubmissionEvent,
  CrossContestPatternReport,
} from './types.js';

export const CONTEST_INTEL_TABLES = [
  'contest_meta_cache',
  'contest_problems_cache',
  'contest_submissions_detail',
  'contest_analyses',
  'contest_pattern_snapshots',
  'contest_fetch_state',
  'contest_public_schedule',
] as const;

export const CONTEST_INTEL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS contest_meta_cache (
  contest_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'CF',
  phase TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 7200,
  start_time_seconds INTEGER,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contest_problems_cache (
  contest_id INTEGER NOT NULL,
  problem_index TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  points REAL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (contest_id, problem_index)
);
CREATE INDEX IF NOT EXISTS idx_ci_problems_contest ON contest_problems_cache(contest_id);

CREATE TABLE IF NOT EXISTS contest_submissions_detail (
  cf_submission_id INTEGER PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  contest_id INTEGER NOT NULL,
  problem_index TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  verdict TEXT NOT NULL,
  programming_language TEXT NOT NULL DEFAULT '',
  creation_time_seconds INTEGER NOT NULL,
  relative_time_seconds INTEGER,
  participant_type TEXT NOT NULL DEFAULT 'PRACTICE',
  passed_test_count INTEGER,
  time_consumed_millis INTEGER,
  memory_consumed_bytes INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ci_subs_handle_contest
  ON contest_submissions_detail(handle_lower, contest_id, creation_time_seconds ASC);

CREATE TABLE IF NOT EXISTS contest_analyses (
  handle_lower TEXT NOT NULL,
  contest_id INTEGER NOT NULL,
  participation_type TEXT NOT NULL,
  analysis_state TEXT NOT NULL,
  analysis_version INTEGER NOT NULL DEFAULT 1,
  input_fingerprint TEXT NOT NULL,
  start_time_seconds INTEGER,
  end_time_seconds INTEGER,
  solved_count INTEGER NOT NULL DEFAULT 0,
  attempted_unsolved_count INTEGER NOT NULL DEFAULT 0,
  user_rating_delta INTEGER,
  payload_json TEXT NOT NULL,
  analyzed_at TEXT NOT NULL,
  PRIMARY KEY (handle_lower, contest_id)
);
CREATE INDEX IF NOT EXISTS idx_ci_analyses_handle_time
  ON contest_analyses(handle_lower, end_time_seconds DESC);
CREATE INDEX IF NOT EXISTS idx_ci_analyses_state
  ON contest_analyses(handle_lower, analysis_state);

CREATE TABLE IF NOT EXISTS contest_pattern_snapshots (
  handle_lower TEXT PRIMARY KEY,
  cutoff_time_seconds INTEGER NOT NULL,
  contests_analyzed INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contest_fetch_state (
  handle_lower TEXT NOT NULL,
  contest_id INTEGER NOT NULL,
  last_attempt_at_ms INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at_ms INTEGER NOT NULL DEFAULT 0,
  standings_available INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  PRIMARY KEY (handle_lower, contest_id)
);

CREATE TABLE IF NOT EXISTS contest_list_sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_synced_at_ms INTEGER NOT NULL DEFAULT 0,
  contest_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS contest_public_schedule (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  fetched_at_ms INTEGER NOT NULL,
  contests_json TEXT NOT NULL
);
`;

export async function ensureContestSchema(sql: SqlExecutor): Promise<void> {
  await sql.exec(CONTEST_INTEL_SCHEMA_SQL);
  await sql.run(
    `INSERT OR IGNORE INTO contest_list_sync_meta (id, last_synced_at_ms, contest_count) VALUES (1, 0, 0)`,
  );
}

export async function wipeContestData(sql: SqlExecutor, handle?: string): Promise<void> {
  await ensureContestSchema(sql);
  await sql.transaction(async () => {
    if (handle) {
      const h = normalizeHandle(handle);
      await sql.run('DELETE FROM contest_submissions_detail WHERE handle_lower = ?', [h]);
      await sql.run('DELETE FROM contest_analyses WHERE handle_lower = ?', [h]);
      await sql.run('DELETE FROM contest_pattern_snapshots WHERE handle_lower = ?', [h]);
      await sql.run('DELETE FROM contest_fetch_state WHERE handle_lower = ?', [h]);
    } else {
      for (const table of CONTEST_INTEL_TABLES) {
        await sql.run(`DELETE FROM ${table}`);
      }
      await sql.run('UPDATE contest_list_sync_meta SET last_synced_at_ms = 0, contest_count = 0 WHERE id = 1');
    }
  });
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export class ContestIntelStore {
  private initialized = false;

  constructor(public readonly sql: SqlExecutor) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    await ensureContestSchema(this.sql);
    this.initialized = true;
  }

  async getContestListSyncTimeMs(): Promise<number> {
    await this.init();
    const row = await this.sql.get<{ last_synced_at_ms: number }>(
      'SELECT last_synced_at_ms FROM contest_list_sync_meta WHERE id = 1',
    );
    return Number(row?.last_synced_at_ms ?? 0);
  }

  async getPublicSchedule(): Promise<PublicContestSchedule | null> {
    await this.init();
    const row = await this.sql.get<{ fetched_at_ms: number; contests_json: string }>(
      'SELECT fetched_at_ms, contests_json FROM contest_public_schedule WHERE id = 1',
    );
    return row ? { fetchedAtMs: row.fetched_at_ms, contests: parseJsonArray(row.contests_json) } : null;
  }

  async upsertContestMetaList(contests: ContestMetaRecord[], listFetchedAtMs?: number): Promise<number> {
    await this.init();
    const schedule = listFetchedAtMs === undefined ? null : makePublicSchedule(contests, listFetchedAtMs);
    const BATCH = 80;
    await this.sql.transaction(async () => {
      for (let i = 0; i < contests.length; i += BATCH) {
        const chunk = contests.slice(i, i + BATCH);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params: SqlParam[] = [];
        for (const c of chunk) {
          params.push(
            c.contestId,
            c.name,
            c.type,
            c.phase,
            c.durationSeconds,
            c.startTimeSeconds,
            c.updatedAt,
          );
        }
        await this.sql.run(
          `INSERT INTO contest_meta_cache (
             contest_id, name, type, phase, duration_seconds, start_time_seconds, updated_at
           ) VALUES ${placeholders}
           ON CONFLICT(contest_id) DO UPDATE SET
             name = excluded.name,
             type = excluded.type,
             phase = excluded.phase,
             duration_seconds = excluded.duration_seconds,
             start_time_seconds = COALESCE(excluded.start_time_seconds, contest_meta_cache.start_time_seconds),
             updated_at = excluded.updated_at`,
          params,
        );
      }
      if (schedule) {
        await this.sql.run(
          'UPDATE contest_list_sync_meta SET last_synced_at_ms = ?, contest_count = ? WHERE id = 1',
          [schedule.fetchedAtMs, contests.length],
        );
        await this.sql.run(
          'INSERT OR REPLACE INTO contest_public_schedule (id, fetched_at_ms, contests_json) VALUES (1, ?, ?)',
          [schedule.fetchedAtMs, JSON.stringify(schedule.contests)],
        );
      }
    });
    return contests.length;
  }

  async getContestMeta(contestId: number): Promise<ContestMetaRecord | null> {
    await this.init();
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM contest_meta_cache WHERE contest_id = ?',
      [contestId],
    );
    if (!row) return null;
    return {
      contestId: Number(row.contest_id),
      name: String(row.name),
      type: String(row.type ?? 'CF'),
      phase: String(row.phase ?? 'FINISHED'),
      durationSeconds: Number(row.duration_seconds ?? 7200),
      startTimeSeconds:
        row.start_time_seconds !== null && row.start_time_seconds !== undefined
          ? Number(row.start_time_seconds)
          : null,
      updatedAt: String(row.updated_at),
    };
  }

  async upsertContestProblems(contestId: number, problems: ContestProblemMeta[]): Promise<void> {
    await this.init();
    if (problems.length === 0) return;
    const now = new Date().toISOString();
    await this.sql.transaction(async () => {
      for (const p of problems) {
        await this.sql.run(
          `INSERT INTO contest_problems_cache (
             contest_id, problem_index, problem_key, name, problem_rating, tags_json, points, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(contest_id, problem_index) DO UPDATE SET
             name = excluded.name,
             problem_rating = COALESCE(excluded.problem_rating, contest_problems_cache.problem_rating),
             tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE contest_problems_cache.tags_json END,
             points = COALESCE(excluded.points, contest_problems_cache.points),
             updated_at = excluded.updated_at`,
          [
            contestId,
            p.problemIndex.trim().toUpperCase(),
            p.problemKey,
            p.name,
            p.problemRating,
            JSON.stringify(p.tags),
            p.points,
            now,
          ],
        );
      }
    });
  }

  async getContestProblems(contestId: number): Promise<ContestProblemMeta[]> {
    await this.init();
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM contest_problems_cache WHERE contest_id = ? ORDER BY problem_index ASC',
      [contestId],
    );
    return rows.map((r) => ({
      contestId: Number(r.contest_id),
      problemIndex: String(r.problem_index),
      problemKey: String(r.problem_key),
      name: String(r.name),
      problemRating:
        r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseJsonArray<string>(r.tags_json),
      points: r.points !== null && r.points !== undefined ? Number(r.points) : null,
    }));
  }

  async upsertContestSubmissions(handle: string, submissions: ContestSubmissionEvent[]): Promise<void> {
    await this.init();
    if (submissions.length === 0) return;
    const handleLower = normalizeHandle(handle);
    const BATCH = 40;
    await this.sql.transaction(async () => {
      for (let i = 0; i < submissions.length; i += BATCH) {
        const chunk = submissions.slice(i, i + BATCH);
        const placeholders = chunk
          .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .join(', ');
        const params: SqlParam[] = [];
        for (const s of chunk) {
          params.push(
            s.cfSubmissionId,
            handleLower,
            s.contestId,
            s.problemIndex,
            s.problemKey,
            s.problemName,
            s.problemRating,
            JSON.stringify(s.tags),
            s.verdict,
            s.programmingLanguage,
            s.creationTimeSeconds,
            s.relativeTimeSeconds,
            s.participantType,
            s.passedTestCount,
            s.timeConsumedMillis,
            s.memoryConsumedBytes,
          );
        }
        await this.sql.run(
          `INSERT INTO contest_submissions_detail (
             cf_submission_id, handle_lower, contest_id, problem_index, problem_key,
             problem_name, problem_rating, tags_json, verdict, programming_language,
             creation_time_seconds, relative_time_seconds, participant_type,
             passed_test_count, time_consumed_millis, memory_consumed_bytes
           ) VALUES ${placeholders}
           ON CONFLICT(cf_submission_id) DO UPDATE SET
             verdict = excluded.verdict,
             problem_rating = COALESCE(excluded.problem_rating, contest_submissions_detail.problem_rating),
             tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE contest_submissions_detail.tags_json END,
             relative_time_seconds = COALESCE(excluded.relative_time_seconds, contest_submissions_detail.relative_time_seconds),
             passed_test_count = COALESCE(excluded.passed_test_count, contest_submissions_detail.passed_test_count)`,
          params,
        );
      }
    });
  }

  async getContestSubmissions(handle: string, contestId: number): Promise<ContestSubmissionEvent[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<Record<string, unknown>>(
      `SELECT * FROM contest_submissions_detail
       WHERE handle_lower = ? AND contest_id = ?
       ORDER BY creation_time_seconds ASC, cf_submission_id ASC`,
      [handleLower, contestId],
    );
    return rows.map((r) => ({
      cfSubmissionId: Number(r.cf_submission_id),
      contestId: Number(r.contest_id),
      problemIndex: String(r.problem_index),
      problemKey: String(r.problem_key),
      problemName: String(r.problem_name),
      problemRating:
        r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseJsonArray<string>(r.tags_json),
      verdict: String(r.verdict),
      programmingLanguage: String(r.programming_language ?? ''),
      creationTimeSeconds: Number(r.creation_time_seconds),
      relativeTimeSeconds:
        r.relative_time_seconds !== null && r.relative_time_seconds !== undefined
          ? Number(r.relative_time_seconds)
          : null,
      participantType: String(r.participant_type ?? 'PRACTICE'),
      passedTestCount:
        r.passed_test_count !== null && r.passed_test_count !== undefined ? Number(r.passed_test_count) : null,
      timeConsumedMillis:
        r.time_consumed_millis !== null && r.time_consumed_millis !== undefined
          ? Number(r.time_consumed_millis)
          : null,
      memoryConsumedBytes:
        r.memory_consumed_bytes !== null && r.memory_consumed_bytes !== undefined
          ? Number(r.memory_consumed_bytes)
          : null,
    }));
  }

  /**
   * Idempotently saves or updates a contest analysis IN PLACE (PK = handle_lower + contest_id).
   * Never creates duplicate rows when metadata or verdicts change.
   */
  async saveContestAnalysis(analysis: ContestAnalysis): Promise<void> {
    await this.init();
    await this.sql.run(
      `INSERT INTO contest_analyses (
         handle_lower, contest_id, participation_type, analysis_state, analysis_version,
         input_fingerprint, start_time_seconds, end_time_seconds, solved_count,
         attempted_unsolved_count, user_rating_delta, payload_json, analyzed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower, contest_id) DO UPDATE SET
         participation_type = excluded.participation_type,
         analysis_state = excluded.analysis_state,
         analysis_version = excluded.analysis_version,
         input_fingerprint = excluded.input_fingerprint,
         start_time_seconds = excluded.start_time_seconds,
         end_time_seconds = excluded.end_time_seconds,
         solved_count = excluded.solved_count,
         attempted_unsolved_count = excluded.attempted_unsolved_count,
         user_rating_delta = excluded.user_rating_delta,
         payload_json = excluded.payload_json,
         analyzed_at = excluded.analyzed_at`,
      [
        analysis.handleLower,
        analysis.contestId,
        analysis.participationType,
        analysis.analysisState,
        analysis.analysisVersion,
        analysis.inputFingerprint,
        analysis.startTimeSeconds,
        analysis.endTimeSeconds,
        analysis.solvedCount,
        analysis.attemptedUnsolvedCount,
        analysis.userRatingDelta,
        JSON.stringify(analysis),
        analysis.analyzedAt,
      ],
    );
  }

  async getContestAnalysis(handle: string, contestId: number): Promise<ContestAnalysis | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<{ payload_json: string }>(
      'SELECT payload_json FROM contest_analyses WHERE handle_lower = ? AND contest_id = ?',
      [handleLower, contestId],
    );
    if (!row) return null;
    return JSON.parse(row.payload_json) as ContestAnalysis;
  }

  async listContestAnalyses(handle: string, limit = 100): Promise<ContestAnalysis[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<{ payload_json: string }>(
      `SELECT payload_json FROM contest_analyses
       WHERE handle_lower = ?
       ORDER BY COALESCE(end_time_seconds, start_time_seconds, contest_id) DESC
       LIMIT ?`,
      [handleLower, limit],
    );
    return rows.map((r) => JSON.parse(r.payload_json) as ContestAnalysis);
  }

  async savePatternSnapshot(report: CrossContestPatternReport): Promise<void> {
    await this.init();
    await this.sql.run(
      `INSERT INTO contest_pattern_snapshots (
         handle_lower, cutoff_time_seconds, contests_analyzed, payload_json, computed_at
       ) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower) DO UPDATE SET
         cutoff_time_seconds = excluded.cutoff_time_seconds,
         contests_analyzed = excluded.contests_analyzed,
         payload_json = excluded.payload_json,
         computed_at = excluded.computed_at`,
      [
        report.handleLower,
        report.cutoffTimeSeconds,
        report.contestsAnalyzed,
        JSON.stringify(report),
        new Date().toISOString(),
      ],
    );
  }

  async getPatternSnapshot(handle: string): Promise<CrossContestPatternReport | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<{ payload_json: string }>(
      'SELECT payload_json FROM contest_pattern_snapshots WHERE handle_lower = ?',
      [handleLower],
    );
    if (!row) return null;
    return JSON.parse(row.payload_json) as CrossContestPatternReport;
  }

  async getFetchState(handle: string, contestId: number): Promise<ContestFetchState | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM contest_fetch_state WHERE handle_lower = ? AND contest_id = ?',
      [handleLower, contestId],
    );
    if (!row) return null;
    return {
      handleLower,
      contestId: Number(row.contest_id),
      lastAttemptAtMs: Number(row.last_attempt_at_ms ?? 0),
      failureCount: Number(row.failure_count ?? 0),
      nextRetryAtMs: Number(row.next_retry_at_ms ?? 0),
      standingsAvailable: Number(row.standings_available ?? 1) === 1,
      lastError: (row.last_error as string | null) ?? null,
    };
  }

  async saveFetchState(state: ContestFetchState): Promise<void> {
    await this.init();
    await this.sql.run(
      `INSERT INTO contest_fetch_state (
         handle_lower, contest_id, last_attempt_at_ms, failure_count,
         next_retry_at_ms, standings_available, last_error
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower, contest_id) DO UPDATE SET
         last_attempt_at_ms = excluded.last_attempt_at_ms,
         failure_count = excluded.failure_count,
         next_retry_at_ms = excluded.next_retry_at_ms,
         standings_available = excluded.standings_available,
         last_error = excluded.last_error`,
      [
        state.handleLower,
        state.contestId,
        state.lastAttemptAtMs,
        state.failureCount,
        state.nextRetryAtMs,
        state.standingsAvailable ? 1 : 0,
        state.lastError,
      ],
    );
  }
}
