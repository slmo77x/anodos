import {normalizeTimezone} from '@anodos/shared';
import type { CoachPick } from './types.js';
import {
  buildCodeforcesProblemUrl,
  getDifficultyBucket,
  getRankByOfficialName,
  getTodayLocalDate,
  normalizeHandle,
  parseLocalDateToUtcMs,
  parseProblemKey,
  unixSecondsToLocalDate,
  type CatalogProblem,
  type CfRatingChangeRecord,
  type CfSubmissionRecord,
  type CfUserProfile,
  type DataFreshnessMeta,
  type SolvedProblemRecord,
} from '@anodos/shared';
import { deriveSolvedProblems } from '@anodos/codeforces';
import {
  computeAscentPath,
  computeCalendarAnalytics,
  computeCoachSolveWindow,
  computeProblemAnalytics,
  computeRatingAnalytics,
  computeTopicAnalytics,
  advanceLivingAchievements,
  advanceLivingContestAchievements,
  toLivingAchievementEvaluations,
  updateLivingContestAchievements,
  type LivingAchievementProgress,
  LIVING_ACHIEVEMENT_CODES,
  type AnalyticsTimeRange,
  type AscentPathVisualization,
  type CalendarAnalytics,
  type ProblemAnalytics,
  type RatingAnalytics,
  type TopicAnalytics,
} from '@anodos/analytics';
import {
  buildAlgorithmicCoachInsight,
  computeRecommendations,
  computeTimerSnapshot,
  endSessionTimer,
  generateWeeklyTrainingPlan,
  pauseSessionTimer,
  resumeSessionTimer,
  type CoachInsightResult,
  type RecommendedProblem,
  type TrainingGoalConfig,
} from '@anodos/training';
import { generateLocalId, type SqlExecutor, type SqlParam } from './executor.js';
import { initializeLocalDatabase } from './schema.js';
import type {
  LocalAccountRecord,
  LocalCatalogSyncState,
  LocalPreferencesRecord,
  LocalSyncStateRecord,
  MlEvalHistoryRecord,
  MlFeedbackEventRecord,
  MlFeedbackEventType,
  MlModelStateRecord,
  MlTopicMasteryRecord,
  StoredAchievementView,
  StoredGoalWithMeta,
  StoredLocalNotification,
  StoredPracticeSession,
  StoredSavedProblem,
  StoredWeeklyPlan,
  SyncSource,
} from './types.js';

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function parseJsonObj(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function problemUrlFromKey(problemKey: string): string {
  const parsed = parseProblemKey(problemKey);
  return buildCodeforcesProblemUrl(parsed);
}

const DEFAULT_GOAL: Omit<TrainingGoalConfig,'targetRating'> = {
  dailyMinutes: 60,
  trainingDays: [1, 2, 3, 4, 5],
  weakTopics: [],
  preferredMinRating: 1000,
  preferredMaxRating: 1600,
  contestPrepGoal: '',
  weeklySolveTarget: 10,
};

export interface DifficultyBucketProblemItem {
  problemKey: string;
  contestId: number | null;
  problemIndex: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  status: 'solved' | 'attempted' | 'unsolved';
  attempts: number;
  lastVerdict: string | null;
  url: string;
}

export interface DailyActivityDetail {
  localDate: string;
  timezone: string;
  submissionsCount: number;
  acceptedCount: number;
  uniqueSolvedCount: number;
  problemsWorked: Array<{
    problemKey: string;
    problemName: string;
    problemRating: number | null;
    tags: string[];
    solved: boolean;
    attempts: number;
    verdicts: string[];
    url: string;
  }>;
  practiceSessions: Array<{
    id: string;
    title: string;
    status: string;
    durationSec: number;
    solvedCount: number;
    totalQueued: number;
  }>;
}

export interface TopicDetailSnapshot {
  tag: string;
  uniqueSolved: number;
  attemptedUnsolved: number;
  totalSubmissions: number;
  acceptanceRatePct: number | null;
  avgDifficulty: number | null;
  maxDifficulty: number | null;
  masteryRating: number | null;
  masteryUncertainty: number | null;
  recentSolves: Array<{
    problemKey: string;
    problemName: string;
    problemRating: number | null;
    firstAcceptedAt: number;
    attemptsBeforeAc: number;
    url: string;
  }>;
  errorExamples: Array<{
    problemKey: string;
    problemName: string;
    problemRating: number | null;
    verdict: string;
    attempts: number;
    url: string;
  }>;
  verdictBreakdown: Array<{ verdict: string; count: number }>;
}

interface AchievementCheckpoint {
  cursor_sec: number;
  cursor_id: number;
  complete: number;
  history_dirty: number;
  ratings_dirty: number;
  progress_json: string;
}

function decodeSubmission(r: Record<string, unknown>): CfSubmissionRecord {
  return {
    cfSubmissionId: Number(r.cf_submission_id),
    contestId: r.contest_id !== null && r.contest_id !== undefined ? Number(r.contest_id) : null,
    problemIndex: String(r.problem_index),
    problemKey: String(r.problem_key),
    problemName: String(r.problem_name),
    problemRating:
      r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
    tags: parseJsonArray<string>(r.tags_json),
    verdict: String(r.verdict),
    programmingLanguage: String(r.programming_language ?? ''),
    creationTimeSeconds: Number(r.creation_time_seconds),
    participantType: String(r.participant_type ?? 'PRACTICE'),
  };
}

export class AnodosLocalRepository {
  private initialization?: Promise<void>;
  private readonly historyReads = new Map<string, Promise<unknown>>();
  private readonly memAnalyticsCache = new Map<string, { fingerprint: string; value: unknown }>();
  private readonly memFingerprintEpoch = new Map<string, number>();

  constructor(public readonly sql: SqlExecutor) {}

  async init(): Promise<void> {
    this.initialization ??= initializeLocalDatabase(this.sql).catch(error => {
      this.initialization = undefined;
      throw error;
    });
    await this.initialization;
  }

  private readCurrentHistory<T>(handle: string, key: string, read: () => Promise<T>): Promise<T> {
    const scoped = handle + ':' + (this.memFingerprintEpoch.get(handle) ?? 0) + ':' + key;
    const active = this.historyReads.get(scoped);
    if (active) return active as Promise<T>;
    const promise = read().finally(() => { this.historyReads.delete(scoped); });
    this.historyReads.set(scoped,promise);
    return promise;
  }

  private bumpHandleEpoch(handleLower: string): void {
    this.memFingerprintEpoch.set(handleLower, (this.memFingerprintEpoch.get(handleLower) ?? 0) + 1);
    for (const key of this.memAnalyticsCache.keys()) {
      if (key.startsWith(`${handleLower}::`)) {
        this.memAnalyticsCache.delete(key);
      }
    }
  }

  async invalidateAnalyticsCache(handle?: string, keyPrefixes?: string[]): Promise<void> {
    await this.init();
    if (!handle) {
      this.memAnalyticsCache.clear();
      this.memFingerprintEpoch.clear();
      await this.sql.run('DELETE FROM local_analytics_cache');
      return;
    }
    const handleLower = normalizeHandle(handle);
    if (!keyPrefixes || keyPrefixes.length === 0) {
      this.bumpHandleEpoch(handleLower);
      await this.sql.run('DELETE FROM local_analytics_cache WHERE handle_lower = ?', [handleLower]);
      return;
    }
    this.memFingerprintEpoch.set(handleLower, (this.memFingerprintEpoch.get(handleLower) ?? 0) + 1);
    for (const k of this.memAnalyticsCache.keys()) {
      if (k.startsWith(`${handleLower}::`) && keyPrefixes.some((p) => k.slice(handleLower.length + 2).startsWith(p))) {
        this.memAnalyticsCache.delete(k);
      }
    }
    for (const prefix of keyPrefixes) {
      await this.sql.run(
        'DELETE FROM local_analytics_cache WHERE handle_lower = ? AND cache_key LIKE ?',
        [handleLower, `${prefix}%`],
      );
    }
  }

  async computeHandleDataFingerprint(handle: string, extra = ''): Promise<string> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<{
      submission_count: number; latest_submission: number | null; solved_count: number;
      rating_count: number; latest_rating: number | null; profile_rating: number | null;
      profile_sync: string | null; goal_update: string | null; plan_update: string | null;
    }>(
      `WITH target(handle) AS (VALUES (?)), submissions AS (
         SELECT COUNT(*) AS submission_count, MAX(cf_submission_id) AS latest_submission
         FROM cf_submissions WHERE handle_lower = (SELECT handle FROM target)
       ), ratings AS (
         SELECT COUNT(*) AS rating_count, MAX(rating_update_time_seconds) AS latest_rating
         FROM cf_rating_history WHERE handle_lower = (SELECT handle FROM target)
       )
       SELECT submissions.*, ratings.*,
         (SELECT COUNT(*) FROM cf_solved_problems WHERE handle_lower = target.handle) AS solved_count,
         profile.rating AS profile_rating, profile.last_synced_at AS profile_sync,
         goal.updated_at AS goal_update,
         (SELECT MAX(updated_at) FROM training_plans WHERE handle_lower = target.handle) AS plan_update
       FROM target CROSS JOIN submissions CROSS JOIN ratings
       LEFT JOIN cf_profiles AS profile ON profile.handle_lower = target.handle
       LEFT JOIN training_goals AS goal ON goal.handle_lower = target.handle`,
      [handleLower],
    );
    return [
      `s:${row?.submission_count ?? 0}:${row?.latest_submission ?? 0}`,
      `u:${row?.solved_count ?? 0}`,
      `r:${row?.rating_count ?? 0}:${row?.latest_rating ?? 0}`,
      `p:${row?.profile_rating ?? 'n'}:${row?.profile_sync ?? 'n'}`,
      `g:${row?.goal_update ?? 'n'}`,
      `pl:${row?.plan_update ?? 'n'}`,
      extra,
    ].join('|');
  }

  async getOrComputeCachedAnalytics<T>(
    handle: string,
    cacheKey: string,
    fingerprintExtra: string,
    computeFn: () => Promise<T | null>,
  ): Promise<T | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const memKey = `${handleLower}::${cacheKey}`;
    const fingerprint = await this.computeHandleDataFingerprint(handleLower, fingerprintExtra);

    const memHit = this.memAnalyticsCache.get(memKey);
    if (memHit && memHit.fingerprint === fingerprint) {
      return memHit.value as T;
    }

    const row = await this.sql.get<{ data_fingerprint: string; payload_json: string }>(
      'SELECT data_fingerprint, payload_json FROM local_analytics_cache WHERE handle_lower = ? AND cache_key = ?',
      [handleLower, cacheKey],
    );
    if (row && row.data_fingerprint === fingerprint) {
      try {
        const parsed = JSON.parse(row.payload_json) as T;
        this.memAnalyticsCache.set(memKey, { fingerprint, value: parsed });
        return parsed;
      } catch {
        // Recompute cleanly if JSON is malformed
      }
    }

    const computed = await computeFn();
    if (computed === null) return null;

    this.memAnalyticsCache.set(memKey, { fingerprint, value: computed });
    await this.sql.run(
      `INSERT INTO local_analytics_cache (handle_lower, cache_key, data_fingerprint, payload_json, computed_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower, cache_key) DO UPDATE SET
         data_fingerprint = excluded.data_fingerprint,
         payload_json = excluded.payload_json,
         computed_at = excluded.computed_at`,
      [handleLower, cacheKey, fingerprint, JSON.stringify(computed), new Date().toISOString()],
    );
    return computed;
  }


  // Accounts & Preferences

  async getPreferences(): Promise<LocalPreferencesRecord> {
    await this.init();
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM local_preferences WHERE id = 1',
    );
    return {
      activeHandle: (row?.active_handle as string | null) ?? null,
      theme: ((row?.theme as string) || 'dark') as LocalPreferencesRecord['theme'],
      locale: ((row?.locale as string) || 'en') as LocalPreferencesRecord['locale'],
      timezone: (row?.timezone as string) || 'UTC',
      syncIntervalMinutes: Number(row?.sync_interval_minutes ?? 15),
      relayFallbackEnabled: Number(row?.relay_fallback_enabled ?? 1) === 1,
      quietHoursStart: (row?.quiet_hours_start as string | null) ?? null,
      quietHoursEnd: (row?.quiet_hours_end as string | null) ?? null,
      notifyDailyReminder: Number(row?.notify_daily_reminder ?? 1) === 1,
      notifyAchievements: Number(row?.notify_achievements ?? 1) === 1,
      mlEnabled: Number(row?.ml_enabled ?? 1) === 1,
      updatedAt: (row?.updated_at as string) || new Date().toISOString(),
    };
  }

  async updatePreferences(
    patch: Partial<Omit<LocalPreferencesRecord, 'updatedAt'>>,
  ): Promise<LocalPreferencesRecord> {
    await this.init();
    const current = await this.getPreferences();
    const next: LocalPreferencesRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.sql.run(
      `UPDATE local_preferences SET
         active_handle = ?,
         theme = ?,
         locale = ?,
         timezone = ?,
         sync_interval_minutes = ?,
         relay_fallback_enabled = ?,
         quiet_hours_start = ?,
         quiet_hours_end = ?,
         notify_daily_reminder = ?,
         notify_achievements = ?,
         ml_enabled = ?,
         updated_at = ?
       WHERE id = 1`,
      [
        next.activeHandle,
        next.theme,
        next.locale,
        next.timezone,
        next.syncIntervalMinutes,
        next.relayFallbackEnabled ? 1 : 0,
        next.quietHoursStart,
        next.quietHoursEnd,
        next.notifyDailyReminder ? 1 : 0,
        next.notifyAchievements ? 1 : 0,
        next.mlEnabled ? 1 : 0,
        next.updatedAt,
      ],
    );
    return next;
  }

  async upsertAccount(handle: string, makeActive = true): Promise<LocalAccountRecord> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const now = new Date().toISOString();
    await this.sql.run(
      `INSERT INTO local_accounts (handle_lower, handle, is_primary, added_at, last_opened_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower) DO UPDATE SET
         handle = excluded.handle,
         is_primary = CASE WHEN excluded.is_primary = 1 THEN 1 ELSE local_accounts.is_primary END,
         last_opened_at = excluded.last_opened_at`,
      [handleLower, handle, makeActive ? 1 : 0, now, now],
    );
    if (makeActive) {
      await this.updatePreferences({ activeHandle: handle });
    }
    return {
      handleLower,
      handle,
      isPrimary: makeActive,
      addedAt: now,
      lastOpenedAt: now,
    };
  }

  async listAccounts(): Promise<LocalAccountRecord[]> {
    await this.init();
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM local_accounts ORDER BY last_opened_at DESC',
    );
    return rows.map((r) => ({
      handleLower: String(r.handle_lower),
      handle: String(r.handle),
      isPrimary: Number(r.is_primary) === 1,
      addedAt: String(r.added_at),
      lastOpenedAt: String(r.last_opened_at),
    }));
  }


  // Sync State & Local Rate Gate Storage

  async getSyncState(handle: string): Promise<LocalSyncStateRecord> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM local_sync_state WHERE handle_lower = ?',
      [handleLower],
    );
    if (!row) {
      return {
        handleLower,
        profileSyncedAtMs: 0,
        ratingSyncedAtMs: 0,
        submissionsSyncedAtMs: 0,
        lastSubmissionId: 0,
        backfillComplete: false,
        backfillNextFrom: 1,
        pendingSubmissionIds: [],
        lastSource: 'none',
        lastError: null,
        updatedAt: new Date(0).toISOString(),
      };
    }
    return {
      handleLower,
      profileSyncedAtMs: Number(row.profile_synced_at_ms ?? 0),
      ratingSyncedAtMs: Number(row.rating_synced_at_ms ?? 0),
      submissionsSyncedAtMs: Number(row.submissions_synced_at_ms ?? 0),
      lastSubmissionId: Number(row.last_submission_id ?? 0),
      backfillComplete: Number(row.backfill_complete ?? 0) === 1,
      backfillNextFrom: Number(row.backfill_next_from ?? 1),
      pendingSubmissionIds: parseJsonArray<number>(row.pending_submission_ids_json),
      lastSource: ((row.last_source as string) || 'none') as SyncSource,
      lastError: (row.last_error as string | null) ?? null,
      updatedAt: String(row.updated_at),
    };
  }

  async saveSyncState(
    handle: string,
    patch: Partial<Omit<LocalSyncStateRecord, 'handleLower' | 'updatedAt'>>,
  ): Promise<LocalSyncStateRecord> {
    await this.init();
    const current = await this.getSyncState(handle);
    const next: LocalSyncStateRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.sql.run(
      `INSERT INTO local_sync_state (
         handle_lower, profile_synced_at_ms, rating_synced_at_ms, submissions_synced_at_ms,
         last_submission_id, backfill_complete, backfill_next_from, pending_submission_ids_json,
         last_source, last_error, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower) DO UPDATE SET
         profile_synced_at_ms = excluded.profile_synced_at_ms,
         rating_synced_at_ms = excluded.rating_synced_at_ms,
         submissions_synced_at_ms = excluded.submissions_synced_at_ms,
         last_submission_id = excluded.last_submission_id,
         backfill_complete = excluded.backfill_complete,
         backfill_next_from = excluded.backfill_next_from,
         pending_submission_ids_json = excluded.pending_submission_ids_json,
         last_source = excluded.last_source,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`,
      [
        next.handleLower,
        next.profileSyncedAtMs,
        next.ratingSyncedAtMs,
        next.submissionsSyncedAtMs,
        next.lastSubmissionId,
        next.backfillComplete ? 1 : 0,
        next.backfillNextFrom,
        JSON.stringify(next.pendingSubmissionIds),
        next.lastSource,
        next.lastError,
        next.updatedAt,
      ],
    );
    return next;
  }

  async getRateLimitNextAllowedMs(): Promise<number> {
    await this.init();
    const row = await this.sql.get<{ next_allowed_at_ms: number }>(
      'SELECT next_allowed_at_ms FROM local_rate_limit_state WHERE id = 1',
    );
    return Number(row?.next_allowed_at_ms ?? 0);
  }

  async setRateLimitNextAllowedMs(nextAllowedAtMs: number): Promise<void> {
    await this.init();
    await this.sql.run(
      'UPDATE local_rate_limit_state SET next_allowed_at_ms = ?, updated_at = ? WHERE id = 1',
      [nextAllowedAtMs, new Date().toISOString()],
    );
  }

  async getCatalogSyncState(): Promise<LocalCatalogSyncState> {
    await this.init();
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM local_catalog_sync_state WHERE id = 1',
    );
    return {
      lastSyncedAtMs: Number(row?.last_synced_at_ms ?? 0),
      problemCount: Number(row?.problem_count ?? 0),
      lastSource: ((row?.last_source as string) || 'none') as SyncSource,
      updatedAt: (row?.updated_at as string) || new Date(0).toISOString(),
    };
  }

  async saveCatalogSyncState(patch: Partial<Omit<LocalCatalogSyncState, 'updatedAt'>>): Promise<void> {
    await this.init();
    const cur = await this.getCatalogSyncState();
    await this.sql.run(
      `UPDATE local_catalog_sync_state
       SET last_synced_at_ms = ?, problem_count = ?, last_source = ?, updated_at = ?
       WHERE id = 1`,
      [
        patch.lastSyncedAtMs ?? cur.lastSyncedAtMs,
        patch.problemCount ?? cur.problemCount,
        patch.lastSource ?? cur.lastSource,
        new Date().toISOString(),
      ],
    );
  }


  // Codeforces Profile, Rating History, Submissions, Solved & Catalog

  async saveCfProfile(profile: CfUserProfile): Promise<void> {
    await this.init();
    await this.sql.run(
      `INSERT INTO cf_profiles (
         handle_lower, handle, avatar, title_photo, rating, max_rating, rank, max_rank,
         contribution, friend_of_count, organization, country, city,
         registration_time_seconds, last_online_time_seconds, last_synced_at, sync_status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
         registration_time_seconds = excluded.registration_time_seconds,
         last_online_time_seconds = excluded.last_online_time_seconds,
         last_synced_at = excluded.last_synced_at,
         sync_status = excluded.sync_status`,
      [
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
        profile.lastSyncedAt ?? new Date().toISOString(),
        profile.syncStatus ?? 'fresh',
      ],
    );
    this.bumpHandleEpoch(profile.handleLower);
  }

  async getCfProfile(handle: string): Promise<CfUserProfile | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM cf_profiles WHERE handle_lower = ?',
      [handleLower],
    );
    if (!row) return null;
    return {
      handle: String(row.handle),
      handleLower: String(row.handle_lower),
      avatar: (row.avatar as string | null) ?? null,
      titlePhoto: (row.title_photo as string | null) ?? null,
      rating: row.rating !== null && row.rating !== undefined ? Number(row.rating) : null,
      maxRating: row.max_rating !== null && row.max_rating !== undefined ? Number(row.max_rating) : null,
      rank: (row.rank as string | null) ?? null,
      maxRank: (row.max_rank as string | null) ?? null,
      contribution: Number(row.contribution ?? 0),
      friendOfCount: Number(row.friend_of_count ?? 0),
      organization: (row.organization as string | null) ?? null,
      country: (row.country as string | null) ?? null,
      city: (row.city as string | null) ?? null,
      registrationTimeSeconds:
        row.registration_time_seconds !== null && row.registration_time_seconds !== undefined
          ? Number(row.registration_time_seconds)
          : null,
      lastOnlineTimeSeconds:
        row.last_online_time_seconds !== null && row.last_online_time_seconds !== undefined
          ? Number(row.last_online_time_seconds)
          : null,
      lastSyncedAt: String(row.last_synced_at),
      syncStatus: ((row.sync_status as string) || 'fresh') as CfUserProfile['syncStatus'],
    };
  }

  async replaceRatingHistory(handle: string, history: CfRatingChangeRecord[]): Promise<void> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const BATCH = 80;
    await this.sql.transaction(async () => {
      await this.sql.run('UPDATE local_achievement_checkpoints SET ratings_dirty=1 WHERE handle_lower=?', [handleLower]);
      await this.sql.run('DELETE FROM cf_rating_history WHERE handle_lower = ?', [handleLower]);
      for (let i = 0; i < history.length; i += BATCH) {
        const chunk = history.slice(i, i + BATCH);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params: SqlParam[] = [];
        for (const r of chunk) {
          params.push(
            handleLower,
            r.contestId,
            r.contestName,
            r.rank,
            r.ratingUpdateTimeSeconds,
            r.oldRating,
            r.newRating,
          );
        }
        await this.sql.run(
          `INSERT INTO cf_rating_history (
             handle_lower, contest_id, contest_name, rank,
             rating_update_time_seconds, old_rating, new_rating
           ) VALUES ${placeholders}`,
          params,
        );
      }
    });
    this.bumpHandleEpoch(handleLower);
  }

  async getRatingHistory(handle: string): Promise<CfRatingChangeRecord[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM cf_rating_history WHERE handle_lower = ? ORDER BY rating_update_time_seconds ASC',
      [handleLower],
    );
    return rows.map((r) => ({
      contestId: Number(r.contest_id),
      contestName: String(r.contest_name),
      rank: Number(r.rank),
      ratingUpdateTimeSeconds: Number(r.rating_update_time_seconds),
      oldRating: Number(r.old_rating),
      newRating: Number(r.new_rating),
    }));
  }

  /**
   * Idempotently upserts submissions in multi-row SQL batches (updating verdict/rating/tags
   * if a previously TESTING submission finished judging) without ever duplicating rows.
   */
  async rememberPick(handle: string, pick: {
    problemKey: string; rating: number | null; tags: string[]; featureVector: number[]; mlStage: string;
  }, shown = Math.floor(Date.now()/1000)) {
    await this.init();
    if (pick.rating === null || !(await this.getPreferences()).mlEnabled) return;
    const h = normalizeHandle(handle);
    const profile = await this.getCfProfile(h);
    await this.sql.run("UPDATE coach_picks SET outcome='expired' WHERE handle=? AND problem=? AND outcome='recommended' AND shown<?",
      [h,pick.problemKey,shown-14*86400]);
    await this.sql.run(`INSERT OR IGNORE INTO coach_picks
      (id,handle,problem,shown,rating,difficulty,tags,features,model)
      VALUES (?,?,?,?,?,?,?,?,?)`, [generateLocalId(),h,pick.problemKey,shown,profile?.rating ?? null,
        pick.rating,JSON.stringify(pick.tags),JSON.stringify(pick.featureVector),'3.3/'+pick.mlStage]);
  }

  async picks(handle: string): Promise<CoachPick[]> {
    await this.init();
    return this.sql.all<CoachPick>('SELECT * FROM coach_picks WHERE handle=? ORDER BY shown DESC,id', [normalizeHandle(handle)]);
  }

  async respondToPick(handle: string, id: string, value: NonNullable<CoachPick['feedback']> | 'skip') {
    await this.init();
    const h = normalizeHandle(handle);
    const now = Math.floor(Date.now()/1000);
    const result = value === 'skip'
      ? await this.sql.run("UPDATE coach_picks SET outcome='skipped',answered=? WHERE handle=? AND id=? AND outcome='recommended'", [now,h,id])
      : await this.sql.run("UPDATE coach_picks SET feedback=?,answered=? WHERE handle=? AND id=? AND outcome IN ('solved','unsolved')", [value,now,h,id]);
    if (!result.changes) throw new Error('Stale recommendation');
    await this.invalidateAnalyticsCache(h,['ml_recs:']);
  }

  // Rebuild affected attempts from canonical IDs. Retries, late verdicts and rejudges never append duplicate evidence.
  private async reconcilePicks(h: string, problems: Set<string>) {
    const rows = await this.sql.all<CoachPick>("SELECT * FROM coach_picks WHERE handle=? AND outcome NOT IN ('skipped','expired')", [h]);
    for (const pick of rows) {
      if (!problems.has(pick.problem)) continue;
      const attempts = await this.sql.all<{id:number; verdict:string|null; time:number}>(
        `SELECT cf_submission_id AS id, verdict, creation_time_seconds AS time FROM cf_submissions
          WHERE handle_lower=? AND problem_key=? AND creation_time_seconds>=?
          ORDER BY creation_time_seconds,cf_submission_id`, [h,pick.problem,pick.shown]);
      if (!attempts.length) continue;
      const first = attempts.findIndex(a=>a.verdict==='OK');
      const outcome = first >= 0 ? 'solved' : attempts.some(a=>a.verdict && a.verdict!=='TESTING') ? 'unsolved' : 'attempted';
      const json = JSON.stringify(first >= 0 ? attempts.slice(0,first+1) : attempts);
      if (json !== pick.attempts || outcome !== pick.outcome)
        await this.sql.run('UPDATE coach_picks SET outcome=?,attempts=? WHERE id=?',[outcome,json,pick.id]);
    }
  }

  async upsertSubmissions(handle: string, submissions: CfSubmissionRecord[]): Promise<number> {
    await this.init();
    if (submissions.length === 0) return 0;
    const handleLower = normalizeHandle(handle);
    let maxId = 0;
    const BATCH = 40; // 40 * 12 = 480 params (< 999 SQLite limit)

    await this.sql.transaction(async () => {
      for (let i = 0; i < submissions.length; i += BATCH) {
        const chunk = submissions.slice(i, i + BATCH);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params: SqlParam[] = [];
        for (const s of chunk) {
          if (s.cfSubmissionId > maxId) maxId = s.cfSubmissionId;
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
            s.participantType,
          );
        }
        await this.sql.run(
          `INSERT INTO cf_submissions (
             cf_submission_id, handle_lower, contest_id, problem_index, problem_key,
             problem_name, problem_rating, tags_json, verdict, programming_language,
             creation_time_seconds, participant_type
           ) VALUES ${placeholders}
           ON CONFLICT(cf_submission_id) DO UPDATE SET
             verdict = excluded.verdict,
             problem_rating = COALESCE(excluded.problem_rating, cf_submissions.problem_rating),
             tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE cf_submissions.tags_json END`,
          params,
        );
      }
      await this.reconcilePicks(handleLower,new Set(submissions.map(s=>s.problemKey)));
    });

    this.bumpHandleEpoch(handleLower);
    return maxId;
  }

  async getSubmissions(handle: string, limit?: number): Promise<CfSubmissionRecord[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const query =
      typeof limit === 'number' && limit > 0
        ? 'SELECT * FROM cf_submissions WHERE handle_lower = ? ORDER BY creation_time_seconds DESC, cf_submission_id DESC LIMIT ?'
        : 'SELECT * FROM cf_submissions WHERE handle_lower = ? ORDER BY creation_time_seconds DESC, cf_submission_id DESC';
    const read = async () => {
      const rows = await this.sql.all<Record<string, unknown>>(query,
        typeof limit === 'number' && limit > 0 ? [handleLower, limit] : [handleLower]);
      return rows.map(decodeSubmission);
    };
    return limit ? read() : this.readCurrentHistory(handleLower, 'submissions', read);
  }

  /**
   * Rebuilds canonical deduplicated `cf_solved_problems` atomically in multi-row SQL batches.
   */
  async rebuildSolvedProblems(handle: string): Promise<SolvedProblemRecord[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const [subs, ratings] = await Promise.all([
      this.getSubmissions(handleLower),
      this.getRatingHistory(handleLower),
    ]);
    const ratedContests = new Set(ratings.map((r) => r.contestId));
    const solved = deriveSolvedProblems(subs, ratedContests);
    const BATCH = 50; // 50 * 12 = 600 params

    await this.sql.transaction(async () => {
      await this.sql.run('DELETE FROM cf_solved_problems WHERE handle_lower = ?', [handleLower]);
      for (let i = 0; i < solved.length; i += BATCH) {
        const chunk = solved.slice(i, i + BATCH);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params: SqlParam[] = [];
        for (const sp of chunk) {
          params.push(
            handleLower,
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
          );
        }
        await this.sql.run(
          `INSERT INTO cf_solved_problems (
             handle_lower, problem_key, contest_id, problem_index, problem_name,
             problem_rating, tags_json, first_accepted_at, first_submission_id,
             attempts_before_ac, total_attempts, is_upsolve
           ) VALUES ${placeholders}`,
          params,
        );
      }
    });

    this.bumpHandleEpoch(handleLower);
    return solved;
  }

  async getSolvedProblems(handle: string): Promise<SolvedProblemRecord[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    return this.readCurrentHistory(handleLower, 'solves', async () => {
      const rows = await this.sql.all<Record<string, unknown>>(
        'SELECT * FROM cf_solved_problems WHERE handle_lower = ? ORDER BY first_accepted_at DESC',
        [handleLower],
      );
      return rows.map((r) => ({
        problemKey: String(r.problem_key),
        contestId: r.contest_id !== null && r.contest_id !== undefined ? Number(r.contest_id) : null,
        problemIndex: String(r.problem_index),
        problemName: String(r.problem_name),
        problemRating:
          r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
        tags: parseJsonArray<string>(r.tags_json),
        firstAcceptedAt: Number(r.first_accepted_at),
        firstSubmissionId: Number(r.first_submission_id),
        attemptsBeforeAc: Number(r.attempts_before_ac ?? 0),
        totalAttempts: Number(r.total_attempts ?? 1),
        isUpsolve: Number(r.is_upsolve ?? 0) === 1,
      }));
    });
  }

  /**
   * Upserts problem catalog in multi-row SQL batches inside chunked transactions
   * so low-end mobile devices stay smooth even across 10,000+ catalog problems.
   */
  async upsertProblemCatalog(problems: CatalogProblem[], chunkSize = 500): Promise<number> {
    await this.init();
    const now = new Date().toISOString();
    const ROW_BATCH = 80; // 80 * 8 = 640 params
    const TAG_BATCH = 200; // 200 * 2 = 400 params

    for (let i = 0; i < problems.length; i += chunkSize) {
      const slice = problems.slice(i, i + chunkSize);
      await this.sql.transaction(async () => {
        for (let j = 0; j < slice.length; j += ROW_BATCH) {
          const batch = slice.slice(j, j + ROW_BATCH);
          const placeholders = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
          const params: SqlParam[] = [];
          const keys: SqlParam[] = [];
          const tagPairs: Array<[string, string]> = [];

          for (const p of batch) {
            keys.push(p.problemKey);
            params.push(
              p.problemKey,
              p.contestId,
              p.problemIndex,
              p.name,
              p.rating,
              JSON.stringify(p.tags),
              p.solvedCount,
              now,
            );
            for (const rawTag of p.tags) {
              const tag = rawTag.trim().toLowerCase();
              if (tag) tagPairs.push([p.problemKey, tag]);
            }
          }

          await this.sql.run(
            `INSERT INTO cf_problem_catalog (
               problem_key, contest_id, problem_index, name, rating, tags_json, solved_count, updated_at
             ) VALUES ${placeholders}
             ON CONFLICT(problem_key) DO UPDATE SET
               name = excluded.name,
               rating = excluded.rating,
               tags_json = excluded.tags_json,
               solved_count = excluded.solved_count,
               updated_at = excluded.updated_at`,
            params,
          );

          const delPlaceholders = keys.map(() => '?').join(', ');
          await this.sql.run(
            `DELETE FROM cf_problem_tags WHERE problem_key IN (${delPlaceholders})`,
            keys,
          );

          for (let t = 0; t < tagPairs.length; t += TAG_BATCH) {
            const tChunk = tagPairs.slice(t, t + TAG_BATCH);
            const tPlaceholders = tChunk.map(() => '(?, ?)').join(', ');
            const tParams: SqlParam[] = [];
            for (const [pk, tg] of tChunk) {
              tParams.push(pk, tg);
            }
            await this.sql.run(
              `INSERT OR IGNORE INTO cf_problem_tags (problem_key, tag) VALUES ${tPlaceholders}`,
              tParams,
            );
          }
        }
      });
    }
    const countRow = await this.sql.get<{ c: number }>('SELECT COUNT(*) as c FROM cf_problem_catalog');
    return Number(countRow?.c ?? problems.length);
  }

  async queryCatalog(filter: {
    unsolvedFor?: string;
    q?: string;
    tag?: string;
    minRating?: number;
    maxRating?: number;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ total: number; items: Array<CatalogProblem & { url: string }> }> {
    await this.init();
    const where: string[] = [];
    const params: Array<string | number | null> = [];
    let joinClause = '';

    if (filter.unsolvedFor) {
      where.push("NOT EXISTS (SELECT 1 FROM cf_submissions s WHERE s.handle_lower=? AND s.problem_key=c.problem_key AND s.verdict='OK')");
      params.push(normalizeHandle(filter.unsolvedFor));
    }
    if (filter.tag && filter.tag.trim()) {
      joinClause = 'INNER JOIN cf_problem_tags t ON t.problem_key = c.problem_key';
      where.push('t.tag = ?');
      params.push(filter.tag.trim().toLowerCase());
    }
    if (filter.q && filter.q.trim()) {
      where.push('(LOWER(c.name) LIKE ? OR LOWER(c.problem_key) LIKE ?)');
      const like = `%${filter.q.trim().toLowerCase()}%`;
      params.push(like, like);
    }
    if (typeof filter.minRating === 'number') {
      where.push('c.rating >= ?');
      params.push(filter.minRating);
    }
    if (typeof filter.maxRating === 'number') {
      where.push('c.rating <= ?');
      params.push(filter.maxRating);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.sql.get<{ c: number }>(
      `SELECT COUNT(DISTINCT c.problem_key) as c FROM cf_problem_catalog c ${joinClause} ${whereSql}`,
      params,
    );
    const limit = Math.max(1, Math.min(500, filter.limit ?? 60));
    const offset = Math.max(0, filter.offset ?? 0);
    const rows = await this.sql.all<Record<string, unknown>>(
      `SELECT DISTINCT c.* FROM cf_problem_catalog c ${joinClause} ${whereSql}
       ORDER BY c.solved_count DESC, c.contest_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    return {
      total: Number(countRow?.c ?? 0),
      items: rows.map((r) => {
        const contestId = Number(r.contest_id);
        const problemIndex = String(r.problem_index);
        return {
          problemKey: String(r.problem_key),
          contestId,
          problemIndex,
          name: String(r.name),
          rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
          tags: parseJsonArray<string>(r.tags_json),
          solvedCount: Number(r.solved_count ?? 0),
          url: buildCodeforcesProblemUrl({ contestId, index: problemIndex }),
        };
      }),
    };
  }


  // Indexed Interactive Drilldown Queries (SQLite-backed, zero full scans)

  async getProblemsByDifficultyBucket(
    handle: string,
    bucket: number,
    limit = 60,
  ): Promise<DifficultyBucketProblemItem[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const minR = bucket;
    const maxR = bucket + 99;

    const [solvedRows, subRows, catalogRes] = await Promise.all([
      this.sql.all<Record<string, unknown>>(
        `SELECT * FROM cf_solved_problems
         WHERE handle_lower = ? AND problem_rating >= ? AND problem_rating <= ?
         ORDER BY first_accepted_at DESC LIMIT ?`,
        [handleLower, minR, maxR, limit],
      ),
      this.sql.all<Record<string, unknown>>(
        `SELECT problem_key, contest_id, problem_index, problem_name, problem_rating, tags_json, verdict,
                COUNT(*) as attempts, MAX(creation_time_seconds) as last_ts
         FROM cf_submissions
         WHERE handle_lower = ? AND problem_rating >= ? AND problem_rating <= ?
         GROUP BY problem_key
         ORDER BY last_ts DESC LIMIT ?`,
        [handleLower, minR, maxR, limit],
      ),
      this.queryCatalog({ minRating: minR, maxRating: maxR, limit: 25 }),
    ]);

    const items = new Map<string, DifficultyBucketProblemItem>();

    for (const r of solvedRows) {
      const pk = String(r.problem_key);
      items.set(pk, {
        problemKey: pk,
        contestId: r.contest_id !== null && r.contest_id !== undefined ? Number(r.contest_id) : null,
        problemIndex: String(r.problem_index),
        problemName: String(r.problem_name),
        problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
        tags: parseJsonArray<string>(r.tags_json),
        status: 'solved',
        attempts: Number(r.total_attempts ?? 1),
        lastVerdict: 'OK',
        url: problemUrlFromKey(pk),
      });
    }

    for (const r of subRows) {
      const pk = String(r.problem_key);
      if (items.has(pk)) continue;
      items.set(pk, {
        problemKey: pk,
        contestId: r.contest_id !== null && r.contest_id !== undefined ? Number(r.contest_id) : null,
        problemIndex: String(r.problem_index),
        problemName: String(r.problem_name),
        problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
        tags: parseJsonArray<string>(r.tags_json),
        status: 'attempted',
        attempts: Number(r.attempts ?? 1),
        lastVerdict: String(r.verdict ?? ''),
        url: problemUrlFromKey(pk),
      });
    }

    for (const c of catalogRes.items) {
      if (items.size >= limit) break;
      if (items.has(c.problemKey)) continue;
      items.set(c.problemKey, {
        problemKey: c.problemKey,
        contestId: c.contestId,
        problemIndex: c.problemIndex,
        problemName: c.name,
        problemRating: c.rating,
        tags: c.tags,
        status: 'unsolved',
        attempts: 0,
        lastVerdict: null,
        url: c.url,
      });
    }

    const order = { attempted: 0, solved: 1, unsolved: 2 } as const;
    return [...items.values()].sort((a, b) => order[a.status] - order[b.status] || b.attempts - a.attempts);
  }

  async getDailyActivityDetail(
    handle: string,
    localDate: string,
    timezone: string,
  ): Promise<DailyActivityDetail> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    // Broad UTC window (+/- 26h around localDate) queried via index, then filtered exactly by timezone
    const utcDayMs = parseLocalDateToUtcMs(localDate);
    const minSec = Math.floor(utcDayMs / 1000) - 93_600;
    const maxSec = Math.floor(utcDayMs / 1000) + 180_000;

    const [subRows, solvedRows, sessionRows] = await Promise.all([
      this.sql.all<Record<string, unknown>>(
        `SELECT * FROM cf_submissions
         WHERE handle_lower = ? AND creation_time_seconds >= ? AND creation_time_seconds <= ?
         ORDER BY creation_time_seconds DESC`,
        [handleLower, minSec, maxSec],
      ),
      this.sql.all<Record<string, unknown>>(
        `SELECT * FROM cf_solved_problems
         WHERE handle_lower = ? AND first_accepted_at >= ? AND first_accepted_at <= ?`,
        [handleLower, minSec, maxSec],
      ),
      this.sql.all<Record<string, unknown>>(
        `SELECT * FROM training_sessions
         WHERE handle_lower = ? AND started_at_ms >= ? AND started_at_ms <= ?
         ORDER BY started_at_ms DESC`,
        [handleLower, minSec * 1000, maxSec * 1000],
      ),
    ]);

    const solvedTodaySet = new Set<string>();
    for (const r of solvedRows) {
      if (unixSecondsToLocalDate(Number(r.first_accepted_at), timezone) === localDate) {
        solvedTodaySet.add(String(r.problem_key));
      }
    }

    const probMap = new Map<
      string,
      {
        problemKey: string;
        problemName: string;
        problemRating: number | null;
        tags: string[];
        solved: boolean;
        attempts: number;
        verdicts: string[];
        url: string;
      }
    >();
    let submissionsCount = 0;
    let acceptedCount = 0;

    for (const r of subRows) {
      const ts = Number(r.creation_time_seconds);
      if (unixSecondsToLocalDate(ts, timezone) !== localDate) continue;
      submissionsCount += 1;
      const verdict = String(r.verdict ?? '');
      if (verdict === 'OK') acceptedCount += 1;
      const pk = String(r.problem_key);
      let entry = probMap.get(pk);
      if (!entry) {
        entry = {
          problemKey: pk,
          problemName: String(r.problem_name),
          problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
          tags: parseJsonArray<string>(r.tags_json),
          solved: solvedTodaySet.has(pk) || verdict === 'OK',
          attempts: 0,
          verdicts: [],
          url: problemUrlFromKey(pk),
        };
        probMap.set(pk, entry);
      }
      entry.attempts += 1;
      if (verdict === 'OK') entry.solved = true;
      if (verdict && !entry.verdicts.includes(verdict)) entry.verdicts.push(verdict);
    }

    const practiceSessions = sessionRows
      .filter((s) => unixSecondsToLocalDate(Math.floor(Number(s.started_at_ms) / 1000), timezone) === localDate)
      .map((s) => {
        const queue = parseJsonArray<{ problemKey: string; solved: boolean }>(s.problem_queue_json);
        const solvedKeys = parseJsonArray<string>(s.solved_keys_json);
        const endedMs = s.ended_at_ms !== null && s.ended_at_ms !== undefined ? Number(s.ended_at_ms) : Date.now();
        const durSec = Math.max(0, Math.round((endedMs - Number(s.started_at_ms) - Number(s.total_paused_ms ?? 0)) / 1000));
        return {
          id: String(s.id),
          title: String(s.title),
          status: String(s.status),
          durationSec: durSec,
          solvedCount: solvedKeys.length,
          totalQueued: queue.length,
        };
      });

    return {
      localDate,
      timezone,
      submissionsCount,
      acceptedCount,
      uniqueSolvedCount: solvedTodaySet.size,
      problemsWorked: [...probMap.values()],
      practiceSessions,
    };
  }

  async getTopicDetail(handle: string, rawTag: string): Promise<TopicDetailSnapshot> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const tag = rawTag.trim().toLowerCase();

    const [solved, submissions, masteries] = await Promise.all([
      this.getSolvedProblems(handleLower),
      this.getSubmissions(handleLower),
      this.getMlTopicMasteries(handleLower),
    ]);

    const solvedInTopic = solved.filter((sp) => sp.tags.some((t) => t.toLowerCase() === tag));
    const solvedSet = new Set(solvedInTopic.map((sp) => sp.problemKey));
    const subsInTopic = submissions.filter((s) => s.tags.some((t) => t.toLowerCase() === tag));

    const rated = solvedInTopic.map((s) => s.problemRating).filter((r): r is number => typeof r === 'number');
    const avgDifficulty = rated.length > 0 ? Math.round(rated.reduce((a, b) => a + b, 0) / rated.length) : null;
    const maxDifficulty = rated.length > 0 ? Math.max(...rated) : null;

    const verdictCounts = new Map<string, number>();
    let okCount = 0;
    const failedByProblem = new Map<
      string,
      { problemKey: string; problemName: string; problemRating: number | null; verdict: string; attempts: number }
    >();

    for (const s of subsInTopic) {
      verdictCounts.set(s.verdict, (verdictCounts.get(s.verdict) ?? 0) + 1);
      if (s.verdict === 'OK') {
        okCount += 1;
      } else {
        const cur = failedByProblem.get(s.problemKey);
        if (!cur) {
          failedByProblem.set(s.problemKey, {
            problemKey: s.problemKey,
            problemName: s.problemName,
            problemRating: s.problemRating,
            verdict: s.verdict,
            attempts: 1,
          });
        } else {
          cur.attempts += 1;
        }
      }
    }

    const attemptedUnsolvedKeys = new Set<string>();
    for (const key of failedByProblem.keys()) {
      if (!solvedSet.has(key)) attemptedUnsolvedKeys.add(key);
    }

    const mastery = masteries.find((m) => m.tag.toLowerCase() === tag) ?? null;

    const errorExamples = [...failedByProblem.values()]
      .sort((a, b) => {
        const aUnsolved = solvedSet.has(a.problemKey) ? 0 : 1;
        const bUnsolved = solvedSet.has(b.problemKey) ? 0 : 1;
        return bUnsolved - aUnsolved || b.attempts - a.attempts;
      })
      .slice(0, 6)
      .map((e) => ({ ...e, url: problemUrlFromKey(e.problemKey) }));

    return {
      tag,
      uniqueSolved: solvedInTopic.length,
      attemptedUnsolved: attemptedUnsolvedKeys.size,
      totalSubmissions: subsInTopic.length,
      acceptanceRatePct: subsInTopic.length > 0 ? Math.round((okCount / subsInTopic.length) * 1000) / 10 : null,
      avgDifficulty,
      maxDifficulty,
      masteryRating: mastery ? Math.round(mastery.masteryRating) : null,
      masteryUncertainty: mastery ? Math.round(mastery.uncertainty) : null,
      recentSolves: solvedInTopic.slice(0, 6).map((sp) => ({
        problemKey: sp.problemKey,
        problemName: sp.problemName,
        problemRating: sp.problemRating,
        firstAcceptedAt: sp.firstAcceptedAt,
        attemptsBeforeAc: sp.attemptsBeforeAc,
        url: problemUrlFromKey(sp.problemKey),
      })),
      errorExamples,
      verdictBreakdown: [...verdictCounts.entries()]
        .map(([verdict, count]) => ({ verdict, count }))
        .sort((a, b) => b.count - a.count),
    };
  }


  // Local Analytics Assembly (Materialized & Fingerprinted via local_analytics_cache)

  async buildFreshness(handle: string, staleAfterMs = 15 * 60_000): Promise<DataFreshnessMeta & { syncSource: SyncSource }> {
    const syncState = await this.getSyncState(handle);
    const lastMs = Math.min(syncState.profileSyncedAtMs, syncState.submissionsSyncedAtMs);
    const isStale = !syncState.backfillComplete || lastMs === 0 || Date.now() - lastMs > staleAfterMs || Boolean(syncState.lastError);
    return {
      lastSyncedAt: lastMs > 0 ? new Date(lastMs).toISOString() : null,
      isStale,
      warning: syncState.lastError,
      source: syncState.lastError
        ? 'stale-fallback'
        : syncState.lastSource === 'direct' || syncState.lastSource === 'relay'
          ? 'live'
          : 'cache',
      syncSource: syncState.lastSource,
    };
  }

  async getDashboardData(handle: string, timezone: string, nowMs = Date.now()): Promise<{
    profile: CfUserProfile;
    rankInfo: ReturnType<typeof getRankByOfficialName>;
    summary: {
      currentRating: number | null;
      maxRating: number | null;
      recentRatingChange: number | null;
      uniqueSolvedCount: number;
      avgSolvedDifficulty: number | null;
      solvedToday: number;
      currentStreak: number;
      longestStreak: number;
      activeDaysLast30: number;
      weeklySolved: number;
      weeklyGoalTarget: number;
      weeklyGoalPct: number;
    };
    dailyMission: {
      title: string;
      problemKey: string | null;
      url: string | null;
      status: string;
    };
    ratingSparkline: RatingAnalytics['history'];
    ascentPath: AscentPathVisualization;
    weakestTopics: TopicAnalytics['weakestCoreTopics'];
    freshness: DataFreshnessMeta & { syncSource: SyncSource };
  } | null> {
    const todayKey = getTodayLocalDate(timezone, nowMs);
    const cached = await this.getOrComputeCachedAnalytics(
      handle,
      `dashboard:${timezone}`,
      `tz:${timezone}|day:${todayKey}`,
      async () => {
        const profile = await this.getCfProfile(handle);
        if (!profile) return null;
        const [ratings, submissions, solved, goal, plan] = await Promise.all([
          this.getRatingHistory(handle),
          this.getSubmissions(handle),
          this.getSolvedProblems(handle),
          this.getGoal(handle),
          this.getActiveWeeklyPlan(handle),
        ]);

        const rating = computeRatingAnalytics(profile, ratings, 'ALL', nowMs);
        const problems = computeProblemAnalytics(solved, submissions);
        const calendar = computeCalendarAnalytics({
          solvedProblems: solved,
          submissions,
          ratingHistory: ratings,
          timezone,
          nowMs,
        });
        const topics = computeTopicAnalytics(solved, submissions, profile.rating, nowMs);
        const ascentPath = computeAscentPath({ profile, solvedProblems: solved, ratingHistory: ratings, calendar });

        const weeklyGoalTarget = goal?.weeklySolveTarget ?? 10;
        const weeklySolved = calendar.solvedThisWeek;
        const weeklyGoalPct = Math.min(100, Math.round((weeklySolved / Math.max(1, weeklyGoalTarget)) * 100));

        const nextPending = plan?.items.find((it) => it.status === 'pending') ?? null;
        const topWeak = topics.weakestCoreTopics[0]?.tag ?? 'dp';
        const dailyMission = nextPending
          ? {
              title: `${nextPending.problemKey} · ${nextPending.problemName}`,
              problemKey: nextPending.problemKey,
              url: nextPending.url,
              status: nextPending.status,
            }
          : {
              title: `Solve 1 ${topWeak} problem near your rating band`,
              problemKey: null,
              url: null,
              status: 'suggested',
            };

        return {
          profile,
          rankInfo: getRankByOfficialName(profile.rank, profile.rating),
          summary: {
            currentRating: rating.currentRating,
            maxRating: rating.maxRating,
            recentRatingChange: rating.recentRatingChange,
            uniqueSolvedCount: problems.uniqueSolvedCount,
            avgSolvedDifficulty: problems.avgSolvedDifficulty,
            solvedToday: calendar.solvedToday,
            currentStreak: calendar.currentStreak,
            longestStreak: calendar.longestStreak,
            activeDaysLast30: calendar.activeDaysLast30,
            weeklySolved,
            weeklyGoalTarget,
            weeklyGoalPct,
          },
          dailyMission,
          ratingSparkline: rating.history.slice(-12),
          ascentPath,
          weakestTopics: topics.weakestCoreTopics.slice(0, 3),
        };
      },
    );
    if (!cached) return null;
    const freshness = await this.buildFreshness(handle);
    return { ...cached, freshness };
  }

  async getFullAnalyticsData(
    handle: string,
    timezone: string,
    range: AnalyticsTimeRange = 'ALL',
    nowMs = Date.now(),
  ): Promise<{
    profile: CfUserProfile;
    rankInfo: ReturnType<typeof getRankByOfficialName>;
    range: AnalyticsTimeRange;
    rating: RatingAnalytics;
    problems: ProblemAnalytics;
    topics: TopicAnalytics;
    calendar: CalendarAnalytics;
    ascentPath: AscentPathVisualization;
    freshness: DataFreshnessMeta & { syncSource: SyncSource };
  } | null> {
    const todayKey = getTodayLocalDate(timezone, nowMs);
    const cached = await this.getOrComputeCachedAnalytics(
      handle,
      `analytics:${timezone}:${range}`,
      `tz:${timezone}|range:${range}|day:${todayKey}`,
      async () => {
        const profile = await this.getCfProfile(handle);
        if (!profile) return null;
        const [ratings, submissions, solved] = await Promise.all([
          this.getRatingHistory(handle),
          this.getSubmissions(handle),
          this.getSolvedProblems(handle),
        ]);
        const rating = computeRatingAnalytics(profile, ratings, range, nowMs);
        const problems = computeProblemAnalytics(solved, submissions);
        const calendar = computeCalendarAnalytics({
          solvedProblems: solved,
          submissions,
          ratingHistory: ratings,
          timezone,
          nowMs,
        });
        const topics = computeTopicAnalytics(solved, submissions, profile.rating, nowMs);
        const ascentPath = computeAscentPath({ profile, solvedProblems: solved, ratingHistory: ratings, calendar });
        return {
          profile,
          rankInfo: getRankByOfficialName(profile.rank, profile.rating),
          range,
          rating,
          problems,
          topics,
          calendar,
          ascentPath,
        };
      },
    );
    if (!cached) return null;
    const freshness = await this.buildFreshness(handle);
    return { ...cached, freshness };
  }

  async getCalendarData(handle: string, timezone: string, nowMs = Date.now()): Promise<{
    handle: string;
    calendar: CalendarAnalytics;
    ascentPath: AscentPathVisualization;
    freshness: DataFreshnessMeta & { syncSource: SyncSource };
  } | null> {
    const todayKey = getTodayLocalDate(timezone, nowMs);
    const cached = await this.getOrComputeCachedAnalytics(
      handle,
      `calendar:${timezone}`,
      `tz:${timezone}|day:${todayKey}`,
      async () => {
        const profile = await this.getCfProfile(handle);
        if (!profile) return null;
        const [ratings, submissions, solved] = await Promise.all([
          this.getRatingHistory(handle),
          this.getSubmissions(handle),
          this.getSolvedProblems(handle),
        ]);
        const calendar = computeCalendarAnalytics({
          solvedProblems: solved,
          submissions,
          ratingHistory: ratings,
          timezone,
          nowMs,
        });
        const ascentPath = computeAscentPath({ profile, solvedProblems: solved, ratingHistory: ratings, calendar });
        return { handle: profile.handle, calendar, ascentPath };
      },
    );
    if (!cached) return null;
    const freshness = await this.buildFreshness(handle);
    return { ...cached, freshness };
  }

  async getPublicProfileData(handle: string, timezone: string, nowMs = Date.now()) {
    const todayKey = getTodayLocalDate(timezone, nowMs);
    return this.getOrComputeCachedAnalytics(
      handle,
      `profile:${timezone}`,
      `tz:${timezone}|day:${todayKey}`,
      async () => {
        const profile = await this.getCfProfile(handle);
        if (!profile) return null;
        const [ratings, submissions, solved] = await Promise.all([
          this.getRatingHistory(handle),
          this.getSubmissions(handle),
          this.getSolvedProblems(handle),
        ]);
        const problems = computeProblemAnalytics(solved, submissions);
        const calendar = computeCalendarAnalytics({
          solvedProblems: solved,
          submissions,
          ratingHistory: ratings,
          timezone,
          nowMs,
        });
        const rankInfo = getRankByOfficialName(profile.rank, profile.rating);
        return {
          isPrivate: false,
          displayName: profile.handle,
          isCfVerified: false,
          profile,
          rankInfo,
          shareCardStats: {
            handle: profile.handle,
            rating: profile.rating,
            maxRating: profile.maxRating,
            rank: rankInfo.label,
            uniqueSolvedCount: problems.uniqueSolvedCount,
            avgDifficulty: problems.avgSolvedDifficulty,
            currentStreak: calendar.currentStreak,
            longestStreak: calendar.longestStreak,
            activeDaysTotal: calendar.activeDaysTotal,
            contestsParticipated: ratings.length,
            verifiedAt: profile.lastSyncedAt,
          },
        };
      },
    );
  }


  // Local Training Goals, Weekly Plans, Coach Insight, Saved & Practice Sessions

  async getGoal(handle: string): Promise<StoredGoalWithMeta | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM training_goals WHERE handle_lower = ?',
      [handleLower],
    );
    if (!row) return null;
    return {
      handleLower,
      targetRating: Number(row.target_rating),
      dailyMinutes: Number(row.daily_minutes),
      trainingDays: parseJsonArray<number>(row.training_days_json),
      weakTopics: parseJsonArray<string>(row.weak_topics_json),
      preferredMinRating: Number(row.preferred_min_rating),
      preferredMaxRating: Number(row.preferred_max_rating),
      contestPrepGoal: String(row.contest_prep_goal ?? ''),
      weeklySolveTarget: Number(row.weekly_solve_target ?? 10),
      updatedAt: String(row.updated_at),
    };
  }

  async clearGoal(handle:string) {
    await this.init();
    await this.sql.run('DELETE FROM training_goals WHERE handle_lower=?',[normalizeHandle(handle)]);
    await this.invalidateAnalyticsCache(handle);
  }

  async saveGoal(handle: string, goal: TrainingGoalConfig): Promise<StoredGoalWithMeta> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const now = new Date().toISOString();
    await this.sql.run(
      `INSERT INTO training_goals (
         handle_lower, target_rating, daily_minutes, training_days_json, weak_topics_json,
         preferred_min_rating, preferred_max_rating, contest_prep_goal, weekly_solve_target, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower) DO UPDATE SET
         target_rating = excluded.target_rating,
         daily_minutes = excluded.daily_minutes,
         training_days_json = excluded.training_days_json,
         weak_topics_json = excluded.weak_topics_json,
         preferred_min_rating = excluded.preferred_min_rating,
         preferred_max_rating = excluded.preferred_max_rating,
         contest_prep_goal = excluded.contest_prep_goal,
         weekly_solve_target = excluded.weekly_solve_target,
         updated_at = excluded.updated_at`,
      [
        handleLower,
        goal.targetRating,
        goal.dailyMinutes,
        JSON.stringify(goal.trainingDays),
        JSON.stringify(goal.weakTopics),
        goal.preferredMinRating,
        goal.preferredMaxRating,
        goal.contestPrepGoal ?? '',
        goal.weeklySolveTarget,
        now,
      ],
    );
    this.bumpHandleEpoch(handleLower);
    return { ...goal, handleLower, updatedAt: now };
  }

  async getBaselineRecommendations(handle: string, limit = 15): Promise<RecommendedProblem[]> {
    const [profile, solved, submissions, goal, catalogRes] = await Promise.all([
      this.getCfProfile(handle),
      this.getSolvedProblems(handle),
      this.getSubmissions(handle),
      this.getGoal(handle),
      this.queryCatalog({ limit: 500 }),
    ]);
    return computeRecommendations({
      userRating: profile?.rating ?? null,
      solvedProblems: solved,
      submissions,
      catalog: catalogRes.items,
      goal: goal ?? undefined,
      limit,
    });
  }

  async getLocalCoachInsight(handle: string, timezone: string, nowMs = Date.now()): Promise<CoachInsightResult> {
    const todayKey = getTodayLocalDate(timezone, nowMs);
    const cached = await this.getOrComputeCachedAnalytics<CoachInsightResult>(
      handle,
      `coach:v2:${timezone}`,
      `tz:${timezone}|day:${todayKey}`,
      async () => {
        const [profile, submissions, solved, goal] = await Promise.all([
          this.getCfProfile(handle),
          this.getSubmissions(handle),
          this.getSolvedProblems(handle),
          this.getGoal(handle),
        ]);
        const calendar = computeCoachSolveWindow(solved, timezone, nowMs);
        let difficultyTotal = 0;
        let rated = 0;
        let upsolved = 0;
        for (const problem of solved) {
          if (problem.isUpsolve) upsolved += 1;
          if (problem.problemRating !== null && getDifficultyBucket(problem.problemRating) !== null) {
            difficultyTotal += problem.problemRating;
            rated += 1;
          }
        }
        const topics = computeTopicAnalytics(solved, submissions, profile?.rating ?? null, nowMs);

        return buildAlgorithmicCoachInsight({
          handle: profile?.handle ?? handle,
          currentRating: profile?.rating ?? null,
          targetRating: goal?.targetRating ?? null,
          uniqueSolvedCount: solved.length,
          currentStreak: calendar.currentStreak,
          solvedThisWeek: calendar.solvedThisWeek,
          weeklyGoalTarget: goal?.weeklySolveTarget ?? 10,
          avgSolvedDifficulty: rated ? Math.round(difficultyTotal / rated) : null,
          weakestTopics: topics.weakestCoreTopics.map((t) => t.tag),
          strongestTopics: topics.strongestTopics.map((t) => t.tag),
          upsolvedCount: upsolved,
        });
      },
    );
    return cached!;
  }

  async getActiveWeeklyPlan(handle: string): Promise<StoredWeeklyPlan | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const plan = await this.sql.get<Record<string, unknown>>(
      `SELECT * FROM training_plans WHERE handle_lower = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
      [handleLower],
    );
    if (!plan) return null;
    const planId = String(plan.id);
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM training_plan_items WHERE plan_id = ? ORDER BY day_index ASC, id ASC',
      [planId],
    );
    const items = rows.map((r) => ({
      id: String(r.id),
      dayIndex: Number(r.day_index),
      scheduledDate: String(r.scheduled_date),
      problemKey: String(r.problem_key),
      problemName: String(r.problem_name),
      problemRating:
        r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseJsonArray<string>(r.tags_json),
      itemType: String(r.item_type),
      reason: String(r.reason ?? ''),
      status: String(r.status),
      completedAt: (r.completed_at as string | null) ?? null,
      url: problemUrlFromKey(String(r.problem_key)),
    }));
    return {
      id: planId,
      handleLower,
      weekStartDate: String(plan.week_start_date),
      weekEndDate: String(plan.week_end_date),
      status: String(plan.status),
      summaryNote: String(plan.summary_note ?? ''),
      completedItems: items.filter((i) => i.status === 'completed').length,
      totalItems: items.length,
      createdAt: String(plan.created_at),
      updatedAt: String(plan.updated_at),
      items,
    };
  }

  async saveFocusedTrainingPlan(
    handle: string,
    input: {
      summaryNote: string;
      weekStartDate: string;
      weekEndDate: string;
      items: Array<{
        dayIndex: number;
        scheduledDate: string;
        problemKey: string;
        problemName: string;
        problemRating: number | null;
        tags: string[];
        itemType: string;
        reason: string;
      }>;
    },
    nowMs = Date.now(),
  ): Promise<StoredWeeklyPlan> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const planId = generateLocalId();
    const now = new Date(nowMs).toISOString();

    await this.sql.transaction(async () => {
      await this.sql.run(
        `UPDATE training_plans SET status = 'archived', updated_at = ? WHERE handle_lower = ? AND status = 'active'`,
        [now, handleLower],
      );
      await this.sql.run(
        `INSERT INTO training_plans (id, handle_lower, week_start_date, week_end_date, status, summary_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        [planId, handleLower, input.weekStartDate, input.weekEndDate, input.summaryNote, now, now],
      );
      for (const item of input.items) {
        await this.sql.run(
          `INSERT INTO training_plan_items (
             id, plan_id, day_index, scheduled_date, problem_key, problem_name,
             problem_rating, tags_json, item_type, reason, status, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL)`,
          [
            generateLocalId(),
            planId,
            item.dayIndex,
            item.scheduledDate,
            item.problemKey,
            item.problemName,
            item.problemRating,
            JSON.stringify(item.tags),
            item.itemType,
            item.reason,
          ],
        );
      }
    });

    this.bumpHandleEpoch(handleLower);
    return (await this.getActiveWeeklyPlan(handleLower))!;
  }

  async generateAndSaveWeeklyPlan(handle: string, timezone: string, nowMs = Date.now(), ranked?: RecommendedProblem[]): Promise<StoredWeeklyPlan> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const [profile, solved, submissions, storedGoal] = await Promise.all([
      this.getCfProfile(handleLower),
      this.getSolvedProblems(handleLower),
      ranked ? [] : this.getSubmissions(handleLower),
      this.getGoal(handleLower),
    ]);
    const goal = storedGoal ?? {
      ...DEFAULT_GOAL,
      preferredMinRating: profile?.rating ? Math.max(800, Math.min(3200, profile.rating - 200)) : 800,
      preferredMaxRating: profile?.rating ? Math.min(3500, profile.rating + 200) : 1200,
    };

    const catalogRes = ranked ? {items:[]} : await this.queryCatalog({limit:500,unsolvedFor:handleLower,
      minRating:goal.preferredMinRating,maxRating:goal.preferredMaxRating});
    const solvedKeys=new Set(solved.map(p=>p.problemKey));
    const generated = generateWeeklyTrainingPlan({
      ranked:ranked?.filter(p=>!solvedKeys.has(p.problemKey)),
      userRating: profile?.rating ?? null,
      solvedProblems: solved,
      submissions,
      catalog: catalogRes.items,
      goal,
      timezone,
      nowMs,
    });

    if(!generated.items.length) throw new Error('No eligible practice problems');
    return this.saveFocusedTrainingPlan(handleLower, generated, nowMs);
  }

  async reconcileWeeklyPlan(handle: string): Promise<{ plan: StoredWeeklyPlan | null; newlyVerified: string[] }> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const plan = await this.getActiveWeeklyPlan(handleLower);
    if (!plan) return { plan: null, newlyVerified: [] };
    const solved = await this.getSolvedProblems(handleLower);
    const solvedMap = new Map(solved.map((s) => [s.problemKey, s]));
    const newlyVerified: string[] = [];
    const now = new Date().toISOString();

    await this.sql.transaction(async () => {
      for (const item of plan.items) {
        if (item.status !== 'completed' && solvedMap.has(item.problemKey)) {
          await this.sql.run(
            `UPDATE training_plan_items SET status = 'completed', completed_at = ? WHERE id = ?`,
            [now, item.id],
          );
          newlyVerified.push(item.problemKey);
        }
      }
      if (newlyVerified.length > 0) {
        await this.sql.run('UPDATE training_plans SET updated_at = ? WHERE id = ?', [now, plan.id]);
      }
    });

    if (newlyVerified.length > 0) {
      this.bumpHandleEpoch(handleLower);
    }
    return { plan: await this.getActiveWeeklyPlan(handleLower), newlyVerified };
  }

  async listSavedProblems(handle: string): Promise<StoredSavedProblem[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM saved_problems WHERE handle_lower = ? ORDER BY saved_at DESC',
      [handleLower],
    );
    return rows.map((r) => ({
      handleLower,
      problemKey: String(r.problem_key),
      problemName: String(r.problem_name),
      problemRating:
        r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseJsonArray<string>(r.tags_json),
      notes: String(r.notes ?? ''),
      savedAt: String(r.saved_at),
      url: problemUrlFromKey(String(r.problem_key)),
    }));
  }

  async saveProblemBookmark(
    handle: string,
    problem: { problemKey: string; problemName: string; problemRating?: number | null; tags?: string[]; notes?: string },
  ): Promise<void> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    await this.sql.run(
      `INSERT INTO saved_problems (handle_lower, problem_key, problem_name, problem_rating, tags_json, notes, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower, problem_key) DO UPDATE SET
         problem_name = excluded.problem_name,
         problem_rating = excluded.problem_rating,
         tags_json = excluded.tags_json,
         notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE saved_problems.notes END`,
      [
        handleLower,
        problem.problemKey,
        problem.problemName,
        problem.problemRating ?? null,
        JSON.stringify(problem.tags ?? []),
        problem.notes ?? '',
        new Date().toISOString(),
      ],
    );
  }

  async removeProblemBookmark(handle: string, problemKey: string): Promise<void> {
    await this.init();
    await this.sql.run('DELETE FROM saved_problems WHERE handle_lower = ? AND problem_key = ?', [
      normalizeHandle(handle),
      problemKey,
    ]);
  }

  // Practice Sessions (100% Local & Offline-Resilient)

  private mapSessionRow(row: Record<string, unknown>): StoredPracticeSession {
    const queueKeys = parseJsonArray<string>(row.problem_queue_json);
    const solvedKeys = parseJsonArray<string>(row.solved_keys_json);
    const solvedSet = new Set(solvedKeys);
    return {
      id: String(row.id),
      handleLower: String(row.handle_lower),
      planId: (row.plan_id as string | null) ?? null,
      title: String(row.title),
      status: String(row.status) as StoredPracticeSession['status'],
      startedAtMs: Number(row.started_at_ms),
      targetDurationSec: Number(row.target_duration_sec),
      pausedAtMs: row.paused_at_ms !== null && row.paused_at_ms !== undefined ? Number(row.paused_at_ms) : null,
      totalPausedMs: Number(row.total_paused_ms ?? 0),
      endedAtMs: row.ended_at_ms !== null && row.ended_at_ms !== undefined ? Number(row.ended_at_ms) : null,
      problemQueue: queueKeys.map((k) => ({
        problemKey: k,
        solved: solvedSet.has(k),
        url: problemUrlFromKey(k),
      })),
      solvedKeys,
      notes: String(row.notes ?? ''),
      updatedAt: String(row.updated_at),
    };
  }

  async runningPracticeSessions(handle: string): Promise<StoredPracticeSession[]> {
    await this.init();
    const rows = await this.sql.all<Record<string, unknown>>(
      "SELECT * FROM training_sessions WHERE handle_lower=? AND status='active'", [normalizeHandle(handle)]);
    return rows.map(row=>this.mapSessionRow(row));
  }

  async listPracticeSessions(handle: string, limit = 30): Promise<StoredPracticeSession[]> {
    await this.init();
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM training_sessions WHERE handle_lower = ? ORDER BY started_at_ms DESC LIMIT ?',
      [normalizeHandle(handle), limit],
    );
    return rows.map((r) => this.mapSessionRow(r));
  }

  async getPracticeSession(sessionId: string): Promise<StoredPracticeSession | null> {
    await this.init();
    const row = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM training_sessions WHERE id = ?',
      [sessionId],
    );
    return row ? this.mapSessionRow(row) : null;
  }

  async startPracticeSession(
    handle: string,
    input: { title?: string; planId?: string | null; targetDurationSec: number; problemKeys: string[] },
    nowMs = Date.now(),
  ): Promise<StoredPracticeSession> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const id = generateLocalId();
    const now = new Date(nowMs).toISOString();
    const title = input.title?.trim() || 'Focused Practice Drill';
    await this.sql.run(
      `INSERT INTO training_sessions (
         id, handle_lower, plan_id, title, status, started_at_ms, target_duration_sec,
         paused_at_ms, total_paused_ms, ended_at_ms, problem_queue_json, solved_keys_json, notes, updated_at
       ) VALUES (?, ?, ?, ?, 'active', ?, ?, NULL, 0, NULL, ?, '[]', '', ?)`,
      [id, handleLower, input.planId ?? null, title, nowMs, input.targetDurationSec, JSON.stringify(input.problemKeys), now],
    );
    return (await this.getPracticeSession(id))!;
  }

  private practiceWrites = Promise.resolve();
  updatePracticeSession(
    sessionId: string,
    action: 'pause' | 'resume' | 'end' | 'abandon' | 'notes' | 'sync',
    opts: { notes?: string; nowMs?: number } = {},
  ) {
    const at = opts.nowMs ?? Date.now();
    const task = this.practiceWrites.then(() => this.applyPracticeUpdate(sessionId, action, {...opts, nowMs: at}));
    this.practiceWrites = task.then(() => {}, () => {});
    return task;
  }

  private async applyPracticeUpdate(
    sessionId: string,
    action: 'pause' | 'resume' | 'end' | 'abandon' | 'notes' | 'sync',
    opts: { notes?: string; nowMs?: number } = {},
  ): Promise<StoredPracticeSession | null> {
    await this.init();
    const cur = await this.getPracticeSession(sessionId);
    if (!cur) return null;
    const terminal = cur.status === 'completed' || cur.status === 'abandoned';
    if (terminal && action !== 'notes' && action !== 'sync') return cur;
    if (action === 'pause' && cur.status !== 'active' || action === 'resume' && cur.status !== 'paused') return cur;
    const nowMs = opts.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let nextTimer = {
      status: cur.status,
      startedAtMs: cur.startedAtMs,
      targetDurationSec: cur.targetDurationSec,
      pausedAtMs: cur.pausedAtMs,
      totalPausedMs: cur.totalPausedMs,
      endedAtMs: cur.endedAtMs,
    };

    if (action === 'pause') {
      nextTimer = pauseSessionTimer(nextTimer, nowMs);
    } else if (action === 'resume') {
      nextTimer = resumeSessionTimer(nextTimer, nowMs);
    } else if (action === 'end') {
      nextTimer = endSessionTimer(nextTimer, nowMs, 'completed');
    } else if (action === 'abandon') {
      nextTimer = endSessionTimer(nextTimer, nowMs, 'abandoned');
    } else {
      // Ensure expired active timer snaps cleanly on read/sync
      const snap = computeTimerSnapshot(nextTimer, nowMs);
      if (snap.isExpired && nextTimer.status === 'active') {
        nextTimer = endSessionTimer(nextTimer, nowMs, 'completed');
      }
    }

    let solvedKeys = [...cur.solvedKeys];
    const completed = !terminal && nextTimer.status === 'completed';
    if (action === 'sync' || completed) {
      const solved = await this.getSolvedProblems(cur.handleLower);
      const solvedSet = new Set(solved.map((s) => s.problemKey));
      const queueKeys = cur.problemQueue.map((q) => q.problemKey);
      solvedKeys = queueKeys.filter((k) => solvedSet.has(k));
    }

    const nextNotes = typeof opts.notes === 'string' ? opts.notes : cur.notes;

    const feedback = completed && (await this.getPreferences()).mlEnabled;
    await this.sql.transaction(async () => {
      await this.sql.run(
      `UPDATE training_sessions SET
         status = ?, paused_at_ms = ?, total_paused_ms = ?, ended_at_ms = ?,
         solved_keys_json = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextTimer.status,
        nextTimer.pausedAtMs,
        nextTimer.totalPausedMs,
        nextTimer.endedAtMs,
        JSON.stringify(solvedKeys),
        nextNotes,
        nowIso,
        sessionId,
      ]);
      if (feedback) {
        for (const problemKey of new Set(cur.problemQueue.map(item => item.problemKey))) {
          await this.recordMlFeedbackEvent({handle: cur.handleLower, problemKey, problemRating: null, tags: [],
            eventType: solvedKeys.includes(problemKey) ? 'session_completed' : 'session_abandoned'});
        }
      }
    });
    return this.getPracticeSession(sessionId);
  }


  // Local Achievements & Local Notifications

  private getAchievementCheckpoint(handleLower: string) {
    return this.sql.get<AchievementCheckpoint>('SELECT * FROM local_achievement_checkpoints WHERE handle_lower=?', [handleLower]);
  }

  private async updateAchievementCheckpoint(handleLower: string, nowMs: number, zone?:string): Promise<string[]> {
    const timezone = normalizeTimezone(zone ?? (await this.getPreferences()).timezone);
    return this.sql.transaction(async () => {
      const [previous, sync] = await Promise.all([this.getAchievementCheckpoint(handleLower), this.getSyncState(handleLower)]);
      const completeHistory = sync.backfillComplete && sync.lastSource === 'direct';
      const rebuild = !previous || (JSON.parse(previous.progress_json).timezone ?? 'UTC') !== timezone || previous.history_dirty === 1 || Boolean(previous.complete) !== completeHistory;
      const append = rebuild ? null : await this.sql.all<Record<string, unknown>>(
        `SELECT next.*,
          EXISTS(SELECT 1 FROM cf_submissions prior WHERE prior.handle_lower=next.handle_lower AND prior.problem_key=next.problem_key
            AND (prior.creation_time_seconds,prior.cf_submission_id) <= (?,?)) AS prior_attempt,
          EXISTS(SELECT 1 FROM cf_submissions prior WHERE prior.handle_lower=next.handle_lower AND prior.problem_key=next.problem_key
            AND prior.verdict='OK' AND (prior.creation_time_seconds,prior.cf_submission_id) <= (?,?)) AS prior_accept,
          CASE WHEN next.participant_type='CONTESTANT' THEN EXISTS (
            SELECT 1 FROM cf_submissions prior WHERE prior.handle_lower=next.handle_lower AND prior.contest_id=next.contest_id
              AND prior.participant_type='CONTESTANT' AND (prior.creation_time_seconds,prior.cf_submission_id) <= (?,?)
          ) ELSE 0 END AS prior_participation,
          CASE WHEN next.participant_type='CONTESTANT' THEN (
            SELECT rating_update_time_seconds FROM cf_rating_history prior
              WHERE prior.handle_lower=next.handle_lower AND prior.contest_id=next.contest_id
          ) END AS prior_rating_time
          FROM cf_submissions AS next WHERE next.handle_lower=?
            AND (next.creation_time_seconds,next.cf_submission_id) > (?,?)
          ORDER BY next.creation_time_seconds DESC,next.cf_submission_id DESC`,
        [previous.cursor_sec,previous.cursor_id,previous.cursor_sec,previous.cursor_id,
          previous.cursor_sec,previous.cursor_id,handleLower,previous.cursor_sec,previous.cursor_id],
      );
      if (append?.length === 0 && !previous?.ratings_dirty) return [];

      const submissions = append ? append.map(row => ({
        ...decodeSubmission(row), priorAccept: Boolean(row.prior_accept), priorAttempt: Boolean(row.prior_attempt),
      })) : (await this.sql.all<Record<string, unknown>>(
        'SELECT * FROM cf_submissions WHERE handle_lower=? ORDER BY creation_time_seconds DESC,cf_submission_id DESC',
        [handleLower],
      )).map(decodeSubmission);
      const solved = deriveSolvedProblems(append
        ? submissions.filter(row => !('priorAccept' in row && row.priorAccept))
        : submissions);
      const progress = advanceLivingAchievements({ solved, submissions, completeHistory, timezone },
        rebuild ? undefined : JSON.parse(previous.progress_json) as LivingAchievementProgress);
      const newContests = new Map<number, number>();
      let contestOrderChanged = false;
      for (const row of append ?? []) {
        if (row.participant_type !== 'CONTESTANT' || row.contest_id == null || row.prior_participation) continue;
        const time = Number(row.creation_time_seconds);
        if (row.prior_rating_time != null) {
          if (time < Number(row.prior_rating_time)) contestOrderChanged = true;
        } else {
          if (time < progress.lastContestAt) contestOrderChanged = true;
          const id = Number(row.contest_id);
          newContests.set(id, Math.min(newContests.get(id) ?? time, time));
        }
      }
      if (rebuild || previous.ratings_dirty || contestOrderChanged) {
        const [official, ratings] = await Promise.all([
          this.sql.all<{ contestId: number; time: number }>(
            `SELECT contest_id AS contestId, MIN(creation_time_seconds) AS time FROM cf_submissions
              WHERE handle_lower=? AND participant_type='CONTESTANT' AND contest_id IS NOT NULL GROUP BY contest_id`, [handleLower]),
          this.getRatingHistory(handleLower),
        ]);
        updateLivingContestAchievements(progress, official, ratings);
      } else {
        advanceLivingContestAchievements(progress, [...newContests.values()]);
      }
      const evaluations = toLivingAchievementEvaluations(progress);
      const last = submissions[0];
      await this.sql.run(
        `INSERT INTO local_achievement_checkpoints (handle_lower,cursor_sec,cursor_id,complete,progress_json)
          VALUES (?,?,?,?,?) ON CONFLICT(handle_lower) DO UPDATE SET cursor_sec=excluded.cursor_sec,
          cursor_id=excluded.cursor_id,complete=excluded.complete,progress_json=excluded.progress_json,
          history_dirty=0,ratings_dirty=0`,
        [handleLower,last?.creationTimeSeconds ?? (rebuild ? 0 : previous.cursor_sec),
          last?.cfSubmissionId ?? (rebuild ? 0 : previous.cursor_id),completeHistory ? 1 : 0,JSON.stringify(timezone === 'UTC' ? progress : {...progress,timezone})],
      );

      const evaluationExists = await this.sql.get('SELECT 1 FROM local_achievement_evaluations WHERE handle_lower=?', [handleLower]);
      const newlyUnlocked: string[] = [];
      for (const ev of evaluations) {
        if (!ev.unlocked || !ev.earnedAt) continue;
        const result = await this.sql.run(
          `INSERT OR IGNORE INTO user_achievements (handle_lower,achievement_code,unlocked_at,progress_value,is_featured)
            VALUES (?,?,?,?,0)`, [handleLower,ev.code,ev.earnedAt,ev.progressValue],
        );
        const earned = Date.parse(ev.earnedAt);
        if (completeHistory && evaluationExists && result.changes && earned >= nowMs - 86_400_000 && earned <= nowMs) {
          newlyUnlocked.push(ev.code);
        }
      }
      if (completeHistory) {
        await this.sql.run('INSERT OR IGNORE INTO local_achievement_evaluations (handle_lower) VALUES (?)', [handleLower]);
      }
      if (newlyUnlocked.length) {
        const badge = await this.sql.get<{ title_en: string; description_en: string }>(
          'SELECT title_en,description_en FROM achievements WHERE code=?', [newlyUnlocked[0]!]);
        await this.sql.run(
          `INSERT INTO local_notifications (id,handle_lower,type,title,body,data_json,is_read,created_at)
            VALUES (?,?,'achievement_unlocked',?,?,?,0,?)`,
          [generateLocalId(),handleLower,badge?.title_en ?? '',badge?.description_en ?? '',
            JSON.stringify({ achievementCode:newlyUnlocked[0],achievementCodes:newlyUnlocked }),new Date(nowMs).toISOString()],
        );
      }
      return newlyUnlocked;
    });
  }

  async evaluateAndPersistAchievements(
    handle: string,
    _timezone: string,
    _socialCounts: { friendsCount?: number; arenaWinsCount?: number } = {},
    nowMs = Date.now(),
  ) {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const newlyUnlocked = await this.updateAchievementCheckpoint(handleLower, nowMs,_timezone);
    return { ...await this.readAchievements(handleLower), newlyUnlocked };
  }

  async refreshAchievements(handle: string, nowMs = Date.now()): Promise<void> {
    await this.init();
    await this.updateAchievementCheckpoint(normalizeHandle(handle), nowMs);
  }

  async getAchievements(handle: string) {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const stored=await this.getAchievementCheckpoint(handleLower);
    if (!stored || (JSON.parse(stored.progress_json).timezone ?? 'UTC')!==normalizeTimezone((await this.getPreferences()).timezone))
      await this.updateAchievementCheckpoint(handleLower, Date.now());
    return this.readAchievements(handleLower);
  }

  private async readAchievements(handleLower: string) {
    const [checkpoint, catalogRows] = await Promise.all([
      this.getAchievementCheckpoint(handleLower),
      this.sql.all<Record<string, unknown>>('SELECT * FROM achievements ORDER BY sort_order ASC'),
    ]);
    const evalMap = new Map(checkpoint ? toLivingAchievementEvaluations(JSON.parse(checkpoint.progress_json) as LivingAchievementProgress)
      .map(ev => [ev.code,ev]) : []);
    const updatedRows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM user_achievements WHERE handle_lower = ?',
      [handleLower],
    );
    const persistedMap = new Map(updatedRows.map((r) => [String(r.achievement_code), r]));

    const all: StoredAchievementView[] = catalogRows.map((row) => {
      const code = String(row.code);
      const ev = evalMap.get(code);
      const persisted = persistedMap.get(code);
      return {
        code,
        category: String(row.category),
        titleEn: String(row.title_en),
        titleAr: String(row.title_ar),
        descriptionEn: String(row.description_en),
        descriptionAr: String(row.description_ar),
        tier: String(row.tier) as StoredAchievementView['tier'],
        iconKey: String(row.icon_key),
        threshold: Number(row.threshold),
        progressValue: Math.max(ev?.progressValue ?? 0, Number(persisted?.progress_value ?? 0)),
        targetValue: ev?.targetValue ?? Number(row.threshold),
        progressPct: persisted ? 100 : (ev?.progressPct ?? 0),
        unlocked: Boolean(persisted),
        unlockedAt: persisted ? String(persisted.unlocked_at) : null,
        isFeatured: Number(persisted?.is_featured ?? 0) === 1,
      };
    });

    const items = all.filter(item => LIVING_ACHIEVEMENT_CODES.has(item.code));
    return {
      unlockedCount: items.filter((i) => i.unlocked).length,
      totalCount: items.length,
      items,
      archived: all.filter(item => item.unlocked && !LIVING_ACHIEVEMENT_CODES.has(item.code)),
    };
  }

  async toggleFeaturedAchievement(handle: string, code: string): Promise<boolean> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const existing = await this.sql.get<{ is_featured: number }>(
      'SELECT is_featured FROM user_achievements WHERE handle_lower = ? AND achievement_code = ?',
      [handleLower, code],
    );
    if (!existing) return false;
    const next = Number(existing.is_featured) === 1 ? 0 : 1;
    await this.sql.run(
      'UPDATE user_achievements SET is_featured = ? WHERE handle_lower = ? AND achievement_code = ?',
      [next, handleLower, code],
    );
    return next === 1;
  }

  async listLocalNotifications(handle: string, limit = 50): Promise<{ unreadCount: number; items: StoredLocalNotification[] }> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<Record<string, unknown>>(
      `SELECT n.*, a.title_ar AS achievement_title_ar, a.description_ar AS achievement_body_ar
       FROM local_notifications n
       LEFT JOIN achievements a ON n.type = 'achievement_unlocked' AND a.code = CASE
         WHEN json_valid(n.data_json) THEN json_extract(n.data_json, '$.achievementCode')
       END
       WHERE n.handle_lower = ? ORDER BY n.created_at DESC LIMIT ?`,
      [handleLower, limit],
    );
    const items: StoredLocalNotification[] = rows.map((r) => ({
      id: String(r.id),
      handleLower,
      type: String(r.type),
      title: String(r.title),
      body: String(r.body),
      data: parseJsonObj(r.data_json),
      isRead: Number(r.is_read) === 1,
      createdAt: String(r.created_at),
      ...(typeof r.achievement_title_ar === 'string' && typeof r.achievement_body_ar === 'string'
        ? { achievementAr: { title: r.achievement_title_ar, body: r.achievement_body_ar } }
        : {}),
    }));
    return {
      unreadCount: items.filter((n) => !n.isRead).length,
      items,
    };
  }

  async markLocalNotificationRead(id: string): Promise<void> {
    await this.init();
    await this.sql.run('UPDATE local_notifications SET is_read = 1 WHERE id = ?', [id]);
  }

  async markAllLocalNotificationsRead(handle: string): Promise<void> {
    await this.init();
    await this.sql.run('UPDATE local_notifications SET is_read = 1 WHERE handle_lower = ?', [
      normalizeHandle(handle),
    ]);
  }


  // On-Device ML State Persistence (Never Transmitted to Any Cloud Server)

  async getMlTopicMasteries(handle: string): Promise<MlTopicMasteryRecord[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM ml_topic_mastery WHERE handle_lower = ?',
      [handleLower],
    );
    return rows.map((r) => ({
      handleLower,
      tag: String(r.tag),
      masteryRating: Number(r.mastery_rating),
      uncertainty: Number(r.uncertainty),
      halfLifeDays: Number(r.half_life_days),
      attemptsCount: Number(r.attempts_count),
      solvedCount: Number(r.solved_count),
      lastEventSec: Number(r.last_event_sec),
      updatedAt: String(r.updated_at),
    }));
  }

  async saveMlTopicMasteries(handle: string, masteries: MlTopicMasteryRecord[]): Promise<void> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const now = new Date().toISOString();
    await this.sql.transaction(async () => {
      await this.sql.run('DELETE FROM ml_topic_mastery WHERE handle_lower = ?', [handleLower]);
      for (const m of masteries) {
        await this.sql.run(
          `INSERT INTO ml_topic_mastery (
             handle_lower, tag, mastery_rating, uncertainty, half_life_days,
             attempts_count, solved_count, last_event_sec, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            handleLower,
            m.tag,
            m.masteryRating,
            m.uncertainty,
            m.halfLifeDays,
            m.attemptsCount,
            m.solvedCount,
            m.lastEventSec,
            now,
          ],
        );
      }
    });
  }

  async recordMlFeedbackEvent(input: {
    handle: string;
    problemKey: string;
    problemRating: number | null;
    tags: string[];
    eventType: MlFeedbackEventType;
    featureVector?: number[];
    outcomeLabel?: number | null;
    createdAtSec?: number;
  }): Promise<MlFeedbackEventRecord> {
    await this.init();
    const handleLower = normalizeHandle(input.handle);
    const id = generateLocalId();
    const createdAtSec = input.createdAtSec ?? Math.floor(Date.now() / 1000);
    const outcomeLabel = input.eventType === 'solved_clean' || input.eventType === 'solved_struggled'
      ? 1 : null;

    await this.sql.run(
      `INSERT INTO ml_feedback_events (
         id, handle_lower, problem_key, problem_rating, tags_json,
         event_type, feature_vector_json, outcome_label, created_at_sec
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        handleLower,
        input.problemKey,
        input.problemRating,
        JSON.stringify(input.tags),
        input.eventType,
        JSON.stringify(input.featureVector ?? []),
        outcomeLabel,
        createdAtSec,
      ],
    );

    return {
      id,
      handleLower,
      problemKey: input.problemKey,
      problemRating: input.problemRating,
      tags: input.tags,
      eventType: input.eventType,
      featureVector: input.featureVector ?? [],
      outcomeLabel,
      createdAtSec,
    };
  }

  async listMlFeedbackEvents(handle: string, limit = 500): Promise<MlFeedbackEventRecord[]> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const rows = await this.sql.all<Record<string, unknown>>(
      'SELECT * FROM ml_feedback_events WHERE handle_lower = ? ORDER BY created_at_sec ASC LIMIT ?',
      [handleLower, limit],
    );
    return rows.map((r) => ({
      id: String(r.id),
      handleLower,
      problemKey: String(r.problem_key),
      problemRating:
        r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseJsonArray<string>(r.tags_json),
      eventType: String(r.event_type) as MlFeedbackEventType,
      featureVector: parseJsonArray<number>(r.feature_vector_json),
      outcomeLabel:
        r.outcome_label !== null && r.outcome_label !== undefined ? Number(r.outcome_label) : null,
      createdAtSec: Number(r.created_at_sec),
    }));
  }

  async getMlModelState(handle: string): Promise<MlModelStateRecord | null> {
    await this.init();
    const handleLower = normalizeHandle(handle);
    const r = await this.sql.get<Record<string, unknown>>(
      'SELECT * FROM ml_model_state WHERE handle_lower = ?',
      [handleLower],
    );
    if (!r) return null;
    return {
      handleLower,
      stage: String(r.stage) as MlModelStateRecord['stage'],
      weights: parseJsonArray<number>(r.weights_json),
      bias: Number(r.bias ?? 0),
      alpha: Number(r.alpha ?? 0),
      samplesTrained: Number(r.samples_trained ?? 0),
      positiveSamples: Number(r.positive_samples ?? 0),
      negativeSamples: Number(r.negative_samples ?? 0),
      baselineLogLoss: r.baseline_log_loss !== null && r.baseline_log_loss !== undefined ? Number(r.baseline_log_loss) : null,
      mlLogLoss: r.ml_log_loss !== null && r.ml_log_loss !== undefined ? Number(r.ml_log_loss) : null,
      baselineNdcg: r.baseline_ndcg !== null && r.baseline_ndcg !== undefined ? Number(r.baseline_ndcg) : null,
      mlNdcg: r.ml_ndcg !== null && r.ml_ndcg !== undefined ? Number(r.ml_ndcg) : null,
      updatedAt: String(r.updated_at),
    };
  }

  async saveMlModelState(state: MlModelStateRecord): Promise<void> {
    await this.init();
    await this.sql.run(
      `INSERT INTO ml_model_state (
         handle_lower, stage, weights_json, bias, alpha, samples_trained,
         positive_samples, negative_samples, baseline_log_loss, ml_log_loss,
         baseline_ndcg, ml_ndcg, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(handle_lower) DO UPDATE SET
         stage = excluded.stage,
         weights_json = excluded.weights_json,
         bias = excluded.bias,
         alpha = excluded.alpha,
         samples_trained = excluded.samples_trained,
         positive_samples = excluded.positive_samples,
         negative_samples = excluded.negative_samples,
         baseline_log_loss = excluded.baseline_log_loss,
         ml_log_loss = excluded.ml_log_loss,
         baseline_ndcg = excluded.baseline_ndcg,
         ml_ndcg = excluded.ml_ndcg,
         updated_at = excluded.updated_at`,
      [
        state.handleLower,
        state.stage,
        JSON.stringify(state.weights),
        state.bias,
        state.alpha,
        state.samplesTrained,
        state.positiveSamples,
        state.negativeSamples,
        state.baselineLogLoss,
        state.mlLogLoss,
        state.baselineNdcg,
        state.mlNdcg,
        state.updatedAt,
      ],
    );
  }

  async recordMlEvalRun(run: Omit<MlEvalHistoryRecord, 'id'>): Promise<void> {
    await this.init();
    await this.sql.run(
      `INSERT INTO ml_eval_history (
         id, handle_lower, evaluated_at, train_size, test_size,
         baseline_metrics_json, ml_metrics_json, promoted
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generateLocalId(),
        run.handleLower,
        run.evaluatedAt,
        run.trainSize,
        run.testSize,
        JSON.stringify(run.baselineMetrics),
        JSON.stringify(run.mlMetrics),
        run.promoted ? 1 : 0,
      ],
    );
  }

  async resetMlState(handle?: string): Promise<void> {
    await this.init();
    await this.sql.transaction(async () => {
      if (handle) {
        const h = normalizeHandle(handle);
        await this.sql.run('DELETE FROM ml_topic_mastery WHERE handle_lower = ?', [h]);
        await this.sql.run('DELETE FROM coach_picks WHERE handle = ?', [h]);
        await this.sql.run('DELETE FROM ml_feedback_events WHERE handle_lower = ?', [h]);
        await this.sql.run('DELETE FROM ml_model_state WHERE handle_lower = ?', [h]);
        await this.sql.run('DELETE FROM ml_eval_history WHERE handle_lower = ?', [h]);
      } else {
        await this.sql.run('DELETE FROM ml_topic_mastery');
        await this.sql.run('DELETE FROM coach_picks');
        await this.sql.run('DELETE FROM ml_feedback_events');
        await this.sql.run('DELETE FROM ml_model_state');
        await this.sql.run('DELETE FROM ml_eval_history');
      }
    });
    await this.invalidateAnalyticsCache(handle, ['ml_recs:']);
  }
}
