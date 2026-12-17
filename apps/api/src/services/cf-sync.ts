import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import {
  AppError,
  normalizeHandle,
  type CatalogProblem,
  type CfRatingChangeRecord,
  type CfSubmissionRecord,
  type CfUserProfile,
  type DataFreshnessMeta,
  type SolvedProblemRecord,
} from '@anodos/shared';
import {
  CodeforcesClient,
  deriveSolvedProblems,
  normalizeCfRatingChanges,
  normalizeCfSubmissions,
  normalizeCfUser,
  normalizeProblemCatalog,
  type ExternalRateGate,
} from '@anodos/codeforces';
import type { Env } from '../env.js';
import { generateUuid } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';

export class D1RateGate implements ExternalRateGate {
  constructor(private readonly db: D1Database) {}

  async acquireSlot(minIntervalMs: number): Promise<number> {
    if (minIntervalMs <= 0) return 0;
    const now = Date.now();
    const row = await this.db
      .prepare('SELECT next_allowed_at_ms FROM cf_rate_limit_state WHERE id = 1')
      .first<{ next_allowed_at_ms: number }>();

    const currentNext = row?.next_allowed_at_ms ?? 0;
    const slotTime = Math.max(now, currentNext);
    const nextAfterSlot = slotTime + minIntervalMs;

    await this.db
      .prepare(
        `INSERT INTO cf_rate_limit_state (id, next_allowed_at_ms, updated_at)
         VALUES (1, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET next_allowed_at_ms = excluded.next_allowed_at_ms, updated_at = datetime('now')`,
      )
      .bind(nextAfterSlot)
      .run();

    return Math.max(0, slotTime - now);
  }
}

export function createCodeforcesClient(db: D1Database, env: Env): CodeforcesClient {
  const minIntervalMs = Number(env.CF_RATE_LIMIT_MIN_INTERVAL_MS ?? '2100');
  return new CodeforcesClient({
    baseUrl: env.CF_API_BASE_URL || 'https://codeforces.com/api',
    minIntervalMs: Number.isFinite(minIntervalMs) ? minIntervalMs : 2100,
    externalGate: new D1RateGate(db),
  });
}

async function getConfigNumber(db: D1Database, key: string, fallback: number): Promise<number> {
  const row = await db
    .prepare('SELECT value_json FROM service_config WHERE key = ?')
    .bind(key)
    .first<{ value_json: string }>();
  if (!row) return fallback;
  try {
    const parsed = Number(JSON.parse(row.value_json));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function runBatched(db: D1Database, statements: D1PreparedStatement[], chunkSize = 80): Promise<void> {
  for (let i = 0; i < statements.length; i += chunkSize) {
    const slice = statements.slice(i, i + chunkSize);
    if (slice.length > 0) {
      await db.batch(slice);
    }
  }
}

export async function getCachedProfile(db: D1Database, handleLower: string): Promise<(CfUserProfile & { lastSubmissionId: number }) | null> {
  const row = await db
    .prepare('SELECT * FROM cf_profiles WHERE handle_lower = ?')
    .bind(handleLower)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    handle: String(row.handle),
    handleLower: String(row.handle_lower),
    avatar: (row.avatar as string | null) ?? null,
    titlePhoto: (row.title_photo as string | null) ?? null,
    rating: typeof row.rating === 'number' ? row.rating : null,
    maxRating: typeof row.max_rating === 'number' ? row.max_rating : null,
    rank: (row.rank as string | null) ?? null,
    maxRank: (row.max_rank as string | null) ?? null,
    contribution: Number(row.contribution ?? 0),
    friendOfCount: Number(row.friend_of_count ?? 0),
    organization: (row.organization as string | null) ?? null,
    country: (row.country as string | null) ?? null,
    city: (row.city as string | null) ?? null,
    registrationTimeSeconds: typeof row.registration_time === 'number' ? row.registration_time : null,
    lastOnlineTimeSeconds: typeof row.last_online_time === 'number' ? row.last_online_time : null,
    lastSyncedAt: (row.last_synced_at as string | null) ?? null,
    syncStatus: (row.sync_status as CfUserProfile['syncStatus']) ?? 'stale',
    lastError: (row.last_error as string | null) ?? null,
    lastSubmissionId: Number(row.last_submission_id ?? 0),
  };
}

export async function getCachedRatingHistory(db: D1Database, handleLower: string): Promise<CfRatingChangeRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT contest_id, contest_name, rank, rating_update_time, old_rating, new_rating
       FROM cf_rating_history
       WHERE handle_lower = ?
       ORDER BY rating_update_time ASC`,
    )
    .bind(handleLower)
    .all<Record<string, unknown>>();

  return (results ?? []).map((r) => ({
    contestId: Number(r.contest_id),
    contestName: String(r.contest_name),
    rank: Number(r.rank),
    ratingUpdateTimeSeconds: Number(r.rating_update_time),
    oldRating: Number(r.old_rating),
    newRating: Number(r.new_rating),
  }));
}

export async function getCachedSubmissions(
  db: D1Database,
  handleLower: string,
  limit = 5000,
): Promise<CfSubmissionRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT cf_submission_id, contest_id, problem_index, problem_key, problem_name,
              problem_rating, tags_json, verdict, programming_language, creation_time, participant_type
       FROM cf_submissions
       WHERE handle_lower = ?
       ORDER BY creation_time DESC, cf_submission_id DESC
       LIMIT ?`,
    )
    .bind(handleLower, limit)
    .all<Record<string, unknown>>();

  return (results ?? []).map((r) => ({
    cfSubmissionId: Number(r.cf_submission_id),
    contestId: typeof r.contest_id === 'number' ? r.contest_id : null,
    problemIndex: String(r.problem_index),
    problemKey: String(r.problem_key),
    problemName: String(r.problem_name),
    problemRating: typeof r.problem_rating === 'number' ? r.problem_rating : null,
    tags: safeJsonArray(r.tags_json),
    verdict: String(r.verdict),
    programmingLanguage: String(r.programming_language ?? ''),
    creationTimeSeconds: Number(r.creation_time),
    participantType: String(r.participant_type ?? 'PRACTICE'),
  }));
}

export async function getCachedSolvedProblems(db: D1Database, handleLower: string): Promise<SolvedProblemRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT problem_key, contest_id, problem_index, problem_name, problem_rating, tags_json,
              first_accepted_at, first_submission_id, attempts_before_ac, total_attempts, is_upsolve
       FROM cf_solved_problems
       WHERE handle_lower = ?
       ORDER BY first_accepted_at DESC`,
    )
    .bind(handleLower)
    .all<Record<string, unknown>>();

  return (results ?? []).map((r) => ({
    problemKey: String(r.problem_key),
    contestId: typeof r.contest_id === 'number' ? r.contest_id : null,
    problemIndex: String(r.problem_index),
    problemName: String(r.problem_name),
    problemRating: typeof r.problem_rating === 'number' ? r.problem_rating : null,
    tags: safeJsonArray(r.tags_json),
    firstAcceptedAt: Number(r.first_accepted_at),
    firstSubmissionId: Number(r.first_submission_id),
    attemptsBeforeAc: Number(r.attempts_before_ac ?? 0),
    totalAttempts: Number(r.total_attempts ?? 1),
    isUpsolve: Number(r.is_upsolve) === 1,
  }));
}

export function safeJsonArray(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export interface HandleSyncResult {
  profile: CfUserProfile;
  ratingHistory: CfRatingChangeRecord[];
  submissions: CfSubmissionRecord[];
  solvedProblems: SolvedProblemRecord[];
  freshness: DataFreshnessMeta;
}

export async function syncCodeforcesHandle(
  db: D1Database,
  env: Env,
  rawHandle: string,
  opts: { force?: boolean; cfClient?: CodeforcesClient } = {},
): Promise<HandleSyncResult> {
  const handleLower = normalizeHandle(rawHandle);
  const existing = await getCachedProfile(db, handleLower);
  const ttlSeconds = await getConfigNumber(db, 'cf_sync_profile_ttl_seconds', 300);

  if (!opts.force && existing && existing.lastSyncedAt) {
    const ageSec = (Date.now() - Date.parse(existing.lastSyncedAt)) / 1000;
    if (Number.isFinite(ageSec) && ageSec >= 0 && ageSec < ttlSeconds && existing.syncStatus === 'fresh') {
      const [ratingHistory, submissions, solvedProblems] = await Promise.all([
        getCachedRatingHistory(db, handleLower),
        getCachedSubmissions(db, handleLower),
        getCachedSolvedProblems(db, handleLower),
      ]);
      return {
        profile: existing,
        ratingHistory,
        submissions,
        solvedProblems,
        freshness: {
          lastSyncedAt: existing.lastSyncedAt,
          isStale: false,
          source: 'cache',
        },
      };
    }
  }

  const jobId = generateUuid();
  await db
    .prepare(
      `INSERT INTO sync_jobs (id, job_type, target_key, status, attempts, started_at)
       VALUES (?, 'profile_sync', ?, 'running', 1, datetime('now'))`,
    )
    .bind(jobId, handleLower)
    .run();

  const client = opts.cfClient ?? createCodeforcesClient(db, env);

  try {
    const users = await client.getUserInfo([rawHandle]);
    const rawUser = users[0];
    if (!rawUser) {
      throw new AppError('CF_HANDLE_NOT_FOUND', `Codeforces handle '${rawHandle}' not found.`, 404);
    }

    const syncedAt = new Date().toISOString();
    const profile = normalizeCfUser(rawUser, syncedAt);

    // Fetch official rating history
    const rawRatings = await client.getUserRating(profile.handle);
    const ratingHistory = normalizeCfRatingChanges(rawRatings);

    // Incremental submission sync: if we already have submissions, pull recent batches until hitting lastSubmissionId
    const lastKnownSubId = existing?.lastSubmissionId ?? 0;
    const incomingRaw = [];
    if (lastKnownSubId > 0) {
      let from = 1;
      const pageSize = 100;
      for (let page = 0; page < 5; page++) {
        const batch = await client.getUserStatus(profile.handle, { from, count: pageSize });
        if (batch.length === 0) break;
        let hitExisting = false;
        for (const s of batch) {
          if (s.id <= lastKnownSubId) {
            hitExisting = true;
            break;
          }
          incomingRaw.push(s);
        }
        if (hitExisting || batch.length < pageSize) break;
        from += pageSize;
      }
    } else {
      // Initial sync: pull up to 1500 recent submissions (conservative single call to avoid quota drain)
      const batch = await client.getUserStatus(profile.handle, { from: 1, count: 1500 });
      incomingRaw.push(...batch);
    }

    const normalizedIncoming = normalizeCfSubmissions(incomingRaw);
    const maxIncomingSubId = normalizedIncoming.reduce(
      (max, s) => (s.cfSubmissionId > max ? s.cfSubmissionId : max),
      lastKnownSubId,
    );

    // Upsert cf_profiles first (parent of FK references)
    await db
      .prepare(
        `INSERT INTO cf_profiles (
           handle_lower, handle, avatar, title_photo, rating, max_rating, rank, max_rank,
           contribution, friend_of_count, organization, country, city, registration_time,
           last_online_time, last_synced_at, last_submission_id, sync_status, last_error
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'fresh', NULL)
         ON CONFLICT(handle_lower) DO UPDATE SET
           handle = excluded.handle,
           avatar = excluded.avatar,
           title_photo = excluded.title_photo,
           rating = excluded.rating,
           max_rating = excluded.max_rating,
           rank = excluded.rank,
           max_rank = excluded.max_rank,
           contribution = excluded.contribution,
           friend_of_count = excluded.friend_of_count,
           organization = excluded.organization,
           country = excluded.country,
           city = excluded.city,
           registration_time = excluded.registration_time,
           last_online_time = excluded.last_online_time,
           last_synced_at = excluded.last_synced_at,
           last_submission_id = MAX(cf_profiles.last_submission_id, excluded.last_submission_id),
           sync_status = 'fresh',
           last_error = NULL`,
      )
      .bind(
        profile.handleLower,
        profile.handle,
        profile.avatar,
        profile.titlePhoto,
        profile.rating,
        profile.maxRating,
        profile.rank,
        profile.maxRank,
        profile.contribution,
        profile.friendOfCount,
        profile.organization,
        profile.country,
        profile.city,
        profile.registrationTimeSeconds,
        profile.lastOnlineTimeSeconds,
        syncedAt,
        maxIncomingSubId,
      )
      .run();

    // Upsert rating history
    if (ratingHistory.length > 0) {
      const ratingStmts = ratingHistory.map((r) =>
        db
          .prepare(
            `INSERT INTO cf_rating_history (handle_lower, contest_id, contest_name, rank, rating_update_time, old_rating, new_rating)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(handle_lower, contest_id) DO UPDATE SET
               contest_name = excluded.contest_name,
               rank = excluded.rank,
               rating_update_time = excluded.rating_update_time,
               old_rating = excluded.old_rating,
               new_rating = excluded.new_rating`,
          )
          .bind(
            profile.handleLower,
            r.contestId,
            r.contestName,
            r.rank,
            r.ratingUpdateTimeSeconds,
            r.oldRating,
            r.newRating,
          ),
      );
      await runBatched(db, ratingStmts);
    }

    // Upsert new submissions
    if (normalizedIncoming.length > 0) {
      const subStmts = normalizedIncoming.map((s) =>
        db
          .prepare(
            `INSERT INTO cf_submissions (
               handle_lower, cf_submission_id, contest_id, problem_index, problem_key,
               problem_name, problem_rating, tags_json, verdict, programming_language,
               creation_time, participant_type
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(handle_lower, cf_submission_id) DO UPDATE SET
               verdict = excluded.verdict,
               problem_rating = COALESCE(excluded.problem_rating, cf_submissions.problem_rating),
               tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE cf_submissions.tags_json END`,
          )
          .bind(
            profile.handleLower,
            s.cfSubmissionId,
            s.contestId,
            s.problemIndex,
            s.problemKey,
            s.problemName,
            s.problemRating,
            JSON.stringify(s.tags),
            s.verdict,
            s.programmingLanguage,
            s.creationTimeSeconds,
            s.participantType,
          ),
      );
      await runBatched(db, subStmts);
    }

    // Load full cached submissions and derive authoritative deduplicated solved set
    const allSubmissions = await getCachedSubmissions(db, profile.handleLower);
    const ratedContestIds = new Set(ratingHistory.map((r) => r.contestId));
    const solvedProblems = deriveSolvedProblems(allSubmissions, ratedContestIds);

    // Persist deduplicated solved problems
    if (solvedProblems.length > 0) {
      const solvedStmts = solvedProblems.map((sp) =>
        db
          .prepare(
            `INSERT INTO cf_solved_problems (
               handle_lower, problem_key, contest_id, problem_index, problem_name,
               problem_rating, tags_json, first_accepted_at, first_submission_id,
               attempts_before_ac, total_attempts, is_upsolve
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(handle_lower, problem_key) DO UPDATE SET
               problem_name = excluded.problem_name,
               problem_rating = COALESCE(excluded.problem_rating, cf_solved_problems.problem_rating),
               tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE cf_solved_problems.tags_json END,
               first_accepted_at = MIN(cf_solved_problems.first_accepted_at, excluded.first_accepted_at),
               attempts_before_ac = excluded.attempts_before_ac,
               total_attempts = excluded.total_attempts,
               is_upsolve = excluded.is_upsolve`,
          )
          .bind(
            profile.handleLower,
            sp.problemKey,
            sp.contestId,
            sp.problemIndex,
            sp.problemName,
            sp.problemRating,
            JSON.stringify(sp.tags),
            sp.firstAcceptedAt,
            sp.firstSubmissionId,
            sp.attemptsBeforeAc,
            sp.totalAttempts,
            sp.isUpsolve ? 1 : 0,
          ),
      );
      await runBatched(db, solvedStmts);
    }

    await db
      .prepare(
        `UPDATE sync_jobs
         SET status = 'completed', finished_at = datetime('now'), items_synced = ?
         WHERE id = ?`,
      )
      .bind(normalizedIncoming.length + ratingHistory.length, jobId)
      .run();

    return {
      profile,
      ratingHistory,
      submissions: allSubmissions,
      solvedProblems,
      freshness: {
        lastSyncedAt: syncedAt,
        isStale: false,
        source: 'live',
      },
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await db
      .prepare(
        `UPDATE sync_jobs
         SET status = 'failed', finished_at = datetime('now'), error_message = ?
         WHERE id = ?`,
      )
      .bind(errMsg.slice(0, 500), jobId)
      .run();

    // If handle genuinely does not exist on Codeforces, do not mask 404
    if (err instanceof AppError && err.code === 'CF_HANDLE_NOT_FOUND') {
      throw err;
    }

    // Graceful stale-data fallback if we have a previous snapshot cached
    if (existing) {
      await db
        .prepare(`UPDATE cf_profiles SET sync_status = 'stale', last_error = ? WHERE handle_lower = ?`)
        .bind(errMsg.slice(0, 300), handleLower)
        .run();

      const [ratingHistory, submissions, solvedProblems] = await Promise.all([
        getCachedRatingHistory(db, handleLower),
        getCachedSubmissions(db, handleLower),
        getCachedSolvedProblems(db, handleLower),
      ]);

      logger.warn('cf_sync_stale_fallback', { handle: handleLower, error: errMsg });

      return {
        profile: { ...existing, syncStatus: 'stale', lastError: errMsg },
        ratingHistory,
        submissions,
        solvedProblems,
        freshness: {
          lastSyncedAt: existing.lastSyncedAt,
          isStale: true,
          source: 'stale-fallback',
          warning: 'Codeforces API is temporarily unreachable; displaying cached snapshot.',
        },
      };
    }

    throw err;
  }
}

export async function syncProblemCatalog(
  db: D1Database,
  env: Env,
  opts: { force?: boolean; cfClient?: CodeforcesClient; maxProblems?: number } = {},
): Promise<{ syncedCount: number; source: 'live' | 'cache' }> {
  const ttlSec = await getConfigNumber(db, 'cf_sync_catalog_ttl_seconds', 21600);
  if (!opts.force) {
    const cached = await db
      .prepare(`SELECT expires_at FROM api_cache WHERE cache_key = 'cf_catalog_synced'`)
      .first<{ expires_at: string }>();
    if (cached && Date.parse(cached.expires_at) > Date.now()) {
      const countRow = await db.prepare('SELECT COUNT(*) as c FROM cf_problem_catalog').first<{ c: number }>();
      if ((countRow?.c ?? 0) > 0) {
        return { syncedCount: countRow!.c, source: 'cache' };
      }
    }
  }

  const jobId = generateUuid();
  await db
    .prepare(
      `INSERT INTO sync_jobs (id, job_type, target_key, status, attempts, started_at)
       VALUES (?, 'catalog_sync', 'problemset.problems', 'running', 1, datetime('now'))`,
    )
    .bind(jobId)
    .run();

  const client = opts.cfClient ?? createCodeforcesClient(db, env);
  try {
    const { problems, problemStatistics } = await client.getProblemsetProblems();
    const normalized = normalizeProblemCatalog(problems, problemStatistics);
    // Keep most recent & well-populated problems (sorted by contestId desc) within D1 free-tier write budget
    const maxProblems = opts.maxProblems ?? 2500;
    const subset = normalized.sort((a, b) => b.contestId - a.contestId).slice(0, maxProblems);

    const stmts = subset.map((p) =>
      db
        .prepare(
          `INSERT INTO cf_problem_catalog (problem_key, contest_id, problem_index, name, rating, tags_json, solved_count, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(problem_key) DO UPDATE SET
             name = excluded.name,
             rating = excluded.rating,
             tags_json = excluded.tags_json,
             solved_count = excluded.solved_count,
             updated_at = datetime('now')`,
        )
        .bind(p.problemKey, p.contestId, p.problemIndex, p.name, p.rating, JSON.stringify(p.tags), p.solvedCount),
    );
    await runBatched(db, stmts, 100);

    const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
    await db
      .prepare(
        `INSERT INTO api_cache (cache_key, payload_json, fetched_at, expires_at)
         VALUES ('cf_catalog_synced', ?, datetime('now'), ?)
         ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = datetime('now'), expires_at = excluded.expires_at`,
      )
      .bind(JSON.stringify({ count: subset.length }), expiresAt)
      .run();

    await db
      .prepare(`UPDATE sync_jobs SET status = 'completed', finished_at = datetime('now'), items_synced = ? WHERE id = ?`)
      .bind(subset.length, jobId)
      .run();

    return { syncedCount: subset.length, source: 'live' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .prepare(`UPDATE sync_jobs SET status = 'failed', finished_at = datetime('now'), error_message = ? WHERE id = ?`)
      .bind(msg.slice(0, 500), jobId)
      .run();
    throw err;
  }
}

export async function syncContestsDirectory(
  db: D1Database,
  env: Env,
  opts: { force?: boolean; cfClient?: CodeforcesClient } = {},
): Promise<{ syncedCount: number; source: 'live' | 'cache' }> {
  if (!opts.force) {
    const cached = await db
      .prepare(`SELECT expires_at FROM api_cache WHERE cache_key = 'cf_contests_synced'`)
      .first<{ expires_at: string }>();
    if (cached && Date.parse(cached.expires_at) > Date.now()) {
      const countRow = await db.prepare('SELECT COUNT(*) as c FROM cf_contests').first<{ c: number }>();
      if ((countRow?.c ?? 0) > 0) {
        return { syncedCount: countRow!.c, source: 'cache' };
      }
    }
  }

  const client = opts.cfClient ?? createCodeforcesClient(db, env);
  const contests = await client.getContestList(false);
  const subset = contests.slice(0, 200);
  const stmts = subset.map((c) =>
    db
      .prepare(
        `INSERT INTO cf_contests (contest_id, name, type, phase, duration_seconds, start_time_seconds, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(contest_id) DO UPDATE SET
           name = excluded.name,
           type = excluded.type,
           phase = excluded.phase,
           duration_seconds = excluded.duration_seconds,
           start_time_seconds = excluded.start_time_seconds,
           updated_at = datetime('now')`,
      )
      .bind(c.id, c.name, c.type, c.phase, c.durationSeconds, c.startTimeSeconds ?? null),
  );
  await runBatched(db, stmts, 100);

  const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO api_cache (cache_key, payload_json, fetched_at, expires_at)
       VALUES ('cf_contests_synced', ?, datetime('now'), ?)
       ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = datetime('now'), expires_at = excluded.expires_at`,
    )
    .bind(JSON.stringify({ count: subset.length }), expiresAt)
    .run();

  return { syncedCount: subset.length, source: 'live' };
}

export async function queryProblemCatalog(
  db: D1Database,
  filters: {
    q?: string;
    minRating?: number;
    maxRating?: number;
    tag?: string;
    limit?: number;
    offset?: number;
  },
): Promise<{ items: CatalogProblem[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.q && filters.q.trim().length > 0) {
    const pattern = `%${filters.q.trim()}%`;
    where.push('(name LIKE ? OR problem_key LIKE ?)');
    params.push(pattern, pattern);
  }
  if (typeof filters.minRating === 'number') {
    where.push('rating >= ?');
    params.push(filters.minRating);
  }
  if (typeof filters.maxRating === 'number') {
    where.push('rating <= ?');
    params.push(filters.maxRating);
  }
  if (filters.tag && filters.tag.trim().length > 0) {
    where.push('tags_json LIKE ?');
    params.push(`%"${filters.tag.trim()}"%`);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(100, Math.max(1, filters.limit ?? 30));
  const offset = Math.max(0, filters.offset ?? 0);

  const countRow = await db
    .prepare(`SELECT COUNT(*) as total FROM cf_problem_catalog ${whereSql}`)
    .bind(...params)
    .first<{ total: number }>();

  const { results } = await db
    .prepare(
      `SELECT problem_key, contest_id, problem_index, name, rating, tags_json, solved_count
       FROM cf_problem_catalog
       ${whereSql}
       ORDER BY contest_id DESC, problem_index ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<Record<string, unknown>>();

  const items: CatalogProblem[] = (results ?? []).map((r) => ({
    problemKey: String(r.problem_key),
    contestId: Number(r.contest_id),
    problemIndex: String(r.problem_index),
    name: String(r.name),
    rating: typeof r.rating === 'number' ? r.rating : null,
    tags: safeJsonArray(r.tags_json),
    solvedCount: Number(r.solved_count ?? 0),
  }));

  return { items, total: countRow?.total ?? 0 };
}
