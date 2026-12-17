import {normalizeTimezone} from '@anodos/shared';
import { AppError, normalizeHandle, type CatalogProblem, type CfRatingChangeRecord, type CfSubmissionRecord, type CfUserProfile } from '@anodos/shared';
import {
  CodeforcesClient,
  normalizeCfRatingChanges,
  normalizeCfSubmissions,
  normalizeCfUser,
  normalizeProblemCatalog,
  type ExternalRateGate,
} from '@anodos/codeforces';
import type { AnodosLocalRepository } from './repository.js';
import type { SyncSource } from './types.js';

export interface SyncProgressEvent {
  handle: string;
  phase: 'profile' | 'rating' | 'submissions' | 'rebuilding' | 'catalog' | 'done';
  syncedSubmissions: number;
  backfillNextFrom: number;
  source: SyncSource;
}

export interface SyncHandleOptions {
  force?: boolean;
  maxBackfillPages?: number;
  backfillPageSize?: number;
  incrementalPageSize?: number;
  cancelPrevious?: boolean;
  timezone?: string;
  onProgress?: (event: SyncProgressEvent) => void;
  /**
   * Called as soon as profile + rating + first submission chunk have committed locally
   * so first-run UI can become interactive while remaining history pages continue in background.
   */
  onPartialReady?: (handle: string) => void;
}

export interface SyncHandleResult {
  handle: string;
  ok: boolean;
  source: SyncSource;
  staleFallback: boolean;
  newSubmissionsCount: number;
  pendingVerdictsTracked: number;
  backfillComplete: boolean;
  warning: string | null;
}

export interface LocalSyncServiceOptions {
  repo: AnodosLocalRepository;
  cfClient?: CodeforcesClient;
  minIntervalMs?: number;
  profileTtlMs?: number;
  submissionsTtlMs?: number;
  catalogTtlMs?: number;
  relayBaseUrl?: string | null;
  relayFetchFn?: typeof fetch;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

/**
 * SQLite-persisted global rate gate ensuring outbound Codeforces requests across
 * app restarts and tabs strictly respect >= minIntervalMs (2100ms default).
 */
export class SqliteRateGate implements ExternalRateGate {
  constructor(
    private readonly repo: AnodosLocalRepository,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  async acquireSlot(minIntervalMs: number): Promise<number> {
    const now = this.nowFn();
    const nextAllowed = await this.repo.getRateLimitNextAllowedMs();
    const waitMs = Math.max(0, nextAllowed - now);
    const reservedAt = now + waitMs;
    await this.repo.setRateLimitNextAllowedMs(reservedAt + minIntervalMs);
    return waitMs;
  }
}

export class LocalSyncService {
  private readonly repo: AnodosLocalRepository;
  private readonly cfClient: CodeforcesClient;
  private readonly profileTtlMs: number;
  private readonly submissionsTtlMs: number;
  private readonly catalogTtlMs: number;
  private readonly relayBaseUrl: string | null;
  private readonly relayFetchFn: typeof fetch;
  private readonly nowFn: () => number;

  private readonly activeSyncs = new Map<string, { controller: AbortController; promise: Promise<SyncHandleResult> }>();
  private readonly runningHandleSyncs = new Set<Promise<SyncHandleResult>>();
  private pauseDepth = 0;
  private activeCatalogSync: Promise<{ ok: boolean; count: number; source: SyncSource; warning: string | null }> | null = null;

  constructor(options: LocalSyncServiceOptions) {
    this.repo = options.repo;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.profileTtlMs = options.profileTtlMs ?? 5 * 60_000;
    this.submissionsTtlMs = options.submissionsTtlMs ?? 3 * 60_000;
    this.catalogTtlMs = options.catalogTtlMs ?? 48 * 60 * 60_000;
    this.relayBaseUrl = options.relayBaseUrl ? options.relayBaseUrl.replace(/\/+$/, '') : null;
    this.relayFetchFn = options.relayFetchFn ?? ((input, init) => fetch(input, init));

    this.cfClient =
      options.cfClient ??
      new CodeforcesClient({
        minIntervalMs: options.minIntervalMs ?? 2100,
        nowFn: this.nowFn,
        sleepFn: options.sleepFn,
        externalGate: new SqliteRateGate(this.repo, this.nowFn),
      });
  }

  public cancelSync(handle: string): void {
    const key = normalizeHandle(handle);
    const active = this.activeSyncs.get(key);
    if (active) {
      active.controller.abort();
      this.activeSyncs.delete(key);
    }
  }

  public isSyncing(handle: string): boolean {
    return this.activeSyncs.has(normalizeHandle(handle));
  }

  /** Prevent outstanding revalidation from writing into a newly cleared local store. */
  public async runWithoutSync<T>(operation: () => Promise<T>): Promise<T> {
    this.pauseDepth++;
    try {
      for (const { controller } of this.activeSyncs.values()) controller.abort();
      await Promise.allSettled([...this.runningHandleSyncs, this.activeCatalogSync]);
      return await operation();
    } finally {
      this.pauseDepth--;
    }
  }

  /**
   * 3-Tier Resilient Local-First Handle Sync:
   * - Tier 1: Direct Official Codeforces API (with resumable backfill checkpointing & pending verdict re-checks)
   * - Tier 2: Optional ANODOS Relay Fallback (only if enabled & configured AND direct fails with 403/429/503/network)
   * - Tier 3: Local SQLite Stale Cache Snapshot (zero data loss, works 100% offline)
   */
  public async syncHandle(handle: string, opts: SyncHandleOptions = {}): Promise<SyncHandleResult> {
    await this.repo.init();
    if (this.pauseDepth) {
      throw new AppError('CF_API_UNAVAILABLE', 'Local maintenance in progress.', 503);
    }
    const cleaned = handle.trim();
    const key = normalizeHandle(cleaned);

    const existing = this.activeSyncs.get(key);
    if (existing) {
      if (opts.cancelPrevious) {
        existing.controller.abort();
        this.activeSyncs.delete(key);
      } else {
        return existing.promise;
      }
    }

    const controller = new AbortController();
    const promise = this.runHandleSync(cleaned, key, opts, controller.signal).finally(() => {
      this.runningHandleSyncs.delete(promise);
      if (this.activeSyncs.get(key)?.controller === controller) {
        this.activeSyncs.delete(key);
      }
    });
    this.runningHandleSyncs.add(promise);

    this.activeSyncs.set(key, { controller, promise });
    return promise;
  }

  private async runHandleSync(
    handle: string,
    handleLower: string,
    opts: SyncHandleOptions,
    signal: AbortSignal,
  ): Promise<SyncHandleResult> {
    const nowMs = this.nowFn();
    const state = await this.repo.getSyncState(handleLower);
    const prefs = await this.repo.getPreferences();
    const existingProfile = await this.repo.getCfProfile(handleLower);
    const tz = normalizeTimezone(opts.timezone ?? prefs.timezone);

    const needsProfile = opts.force || !existingProfile || nowMs - state.profileSyncedAtMs >= this.profileTtlMs;
    const needsSubs =
      opts.force ||
      !state.backfillComplete ||
      state.pendingSubmissionIds.length > 0 ||
      nowMs - state.submissionsSyncedAtMs >= this.submissionsTtlMs;

    if (!needsProfile && !needsSubs && existingProfile) {
      return {
        handle: existingProfile.handle,
        ok: true,
        source: 'cache',
        staleFallback: false,
        newSubmissionsCount: 0,
        pendingVerdictsTracked: state.pendingSubmissionIds.length,
        backfillComplete: state.backfillComplete,
        warning: null,
      };
    }

    // Tier 1: Direct Official Codeforces API
    try {
      const result = await this.syncDirectFromCodeforces(handle, handleLower, state, opts, tz, signal);
      return result;
    } catch (directErr) {
      // Do not fallback if handle genuinely does not exist on Codeforces (404) or request was cancelled
      if (directErr instanceof AppError && (directErr.code === 'CF_HANDLE_NOT_FOUND' || directErr.status === 404)) {
        throw directErr;
      }
      if (signal.aborted) {
        throw directErr;
      }

      // Tier 2: Optional Relay Fallback (when enabled in preferences and relay URL configured)
      if (prefs.relayFallbackEnabled && this.relayBaseUrl) {
        try {
          return await this.syncViaRelayFallback(handle, handleLower, tz, signal);
        } catch {
          // Proceed to Tier 3 stale fallback
        }
      }

      // Tier 3: Serve local SQLite snapshot (including partially committed initial backfill!) with explicit stale warning
      const warning =
        directErr instanceof Error
          ? directErr.message
          : 'Unable to reach Codeforces right now — displaying local cached data.';

      const latestProfile = existingProfile ?? (await this.repo.getCfProfile(handleLower));
      if (latestProfile) {
        if (!existingProfile || !state.backfillComplete) {
          await this.repo.rebuildSolvedProblems(handleLower);
        }
        const latestState = await this.repo.saveSyncState(handleLower, {
          lastError: warning,
        });
        return {
          handle: latestProfile.handle,
          ok: false,
          source: 'cache',
          staleFallback: true,
          newSubmissionsCount: 0,
          pendingVerdictsTracked: latestState.pendingSubmissionIds.length,
          backfillComplete: latestState.backfillComplete,
          warning,
        };
      }

      throw directErr;
    }
  }

  private async syncDirectFromCodeforces(
    handle: string,
    handleLower: string,
    initialState: Awaited<ReturnType<AnodosLocalRepository['getSyncState']>>,
    opts: SyncHandleOptions,
    tz: string,
    signal: AbortSignal,
  ): Promise<SyncHandleResult> {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    let canonicalHandle = handle;

    // 1. User Profile
    opts.onProgress?.({
      handle,
      phase: 'profile',
      syncedSubmissions: 0,
      backfillNextFrom: initialState.backfillNextFrom,
      source: 'direct',
    });
    const users = await this.cfClient.getUserInfo([handle], signal);
    const rawUser = users[0];
    if (!rawUser) {
      throw new AppError('CF_HANDLE_NOT_FOUND', `Codeforces handle "${handle}" was not found.`, 404);
    }
    const profile = normalizeCfUser(rawUser, nowIso);
    canonicalHandle = profile.handle;
    await this.repo.saveCfProfile(profile);
    await this.repo.saveSyncState(handleLower, {
      profileSyncedAtMs: nowMs,
      ...(initialState.lastSource === 'relay' ? { backfillComplete: false, backfillNextFrom: 1 } : {}),
      lastSource: 'direct',
      lastError: null,
    });

    // 2. Rating History (only replace when contest count or latest timestamp changed)
    opts.onProgress?.({
      handle: canonicalHandle,
      phase: 'rating',
      syncedSubmissions: 0,
      backfillNextFrom: initialState.backfillNextFrom,
      source: 'direct',
    });
    let ratingChanged = false;
    let partialRatings = false;
    try {
      const [rawRatings, existingRatings] = await Promise.all([
        this.cfClient.getUserRating(canonicalHandle, signal),
        this.repo.getRatingHistory(handleLower),
      ]);
      const normRatings = normalizeCfRatingChanges(rawRatings);
      if (!normRatings.length && existingRatings.length) throw new Error('Incomplete rating history');
      const lastPrev = existingRatings[existingRatings.length - 1];
      const lastNext = normRatings[normRatings.length - 1];
      ratingChanged =
        existingRatings.length !== normRatings.length ||
        lastPrev?.contestId !== lastNext?.contestId ||
        lastPrev?.newRating !== lastNext?.newRating;
      if (ratingChanged) {
        await this.repo.replaceRatingHistory(handleLower, normRatings);
      }
      await this.repo.saveSyncState(handleLower, { ratingSyncedAtMs: this.nowFn() });
    } catch (err) {
      if (signal.aborted) throw err;
      partialRatings = true;
      // Unrated accounts or temporary rating glitches should not block profile/submissions
    }

    // 3. Submissions — Resumable Chunked Backfill OR Incremental Delta + Pending Verdict Re-Check
    const backfillPageSize = opts.backfillPageSize ?? 1000;
    const maxBackfillPages = opts.maxBackfillPages ?? 12; // up to 12,000 submissions per pass; resumes seamlessly next pass
    const incrementalPageSize = opts.incrementalPageSize ?? 50;

    let currentState = await this.repo.getSyncState(handleLower);
    let totalNewOrUpdated = 0;
    let highestSeenId = currentState.lastSubmissionId;
    const pendingSet = new Set<number>(currentState.pendingSubmissionIds);
    let partialNotified = false;

    if (!currentState.backfillComplete) {
      let from = Math.max(1, currentState.backfillNextFrom);
      let pagesFetched = 0;
      let finished = false;

      while (pagesFetched < maxBackfillPages) {
        if (signal.aborted) {
          throw new AppError('CF_API_UNAVAILABLE', 'Sync cancelled during backfill.', 503);
        }
        const rawBatch = await this.cfClient.getUserStatus(canonicalHandle, {
          from,
          count: backfillPageSize,
          signal,
        });
        const normBatch = normalizeCfSubmissions(rawBatch);
        if (normBatch.length > 0) {
          const maxBatchId = await this.repo.upsertSubmissions(handleLower, normBatch);
          if (maxBatchId > highestSeenId) highestSeenId = maxBatchId;
          totalNewOrUpdated += normBatch.length;
          for (const sub of normBatch) {
            if (!sub.verdict || sub.verdict === 'TESTING') {
              pendingSet.add(sub.cfSubmissionId);
            } else {
              pendingSet.delete(sub.cfSubmissionId);
            }
          }
        }

        pagesFetched += 1;
        from += rawBatch.length;
        finished = rawBatch.length < backfillPageSize;

        // Persist safe resumable checkpoint after EVERY chunk!
        currentState = await this.repo.saveSyncState(handleLower, {
          lastSubmissionId: highestSeenId,
          backfillComplete: finished,
          backfillNextFrom: finished ? 1 : from,
          pendingSubmissionIds: [...pendingSet],
          submissionsSyncedAtMs: this.nowFn(),
          lastSource: 'direct',
          lastError: null,
        });

        opts.onProgress?.({
          handle: canonicalHandle,
          phase: 'submissions',
          syncedSubmissions: totalNewOrUpdated,
          backfillNextFrom: currentState.backfillNextFrom,
          source: 'direct',
        });

        // On multi-page initial imports, materialize page 1 immediately so the UI becomes interactive right away!
        if (!partialNotified && !finished && opts.onPartialReady) {
          partialNotified = true;
          await this.repo.rebuildSolvedProblems(handleLower);
          opts.onPartialReady(canonicalHandle);
        }

        if (finished) break;
      }
    } else {
      // Incremental Delta Sync: fetch from=1 until reaching <= lastSubmissionId AND re-checking any pending TESTING verdicts
      let from = 1;
      const minPendingId = pendingSet.size > 0 ? Math.min(...pendingSet) : Number.POSITIVE_INFINITY;
      const stopThresholdId = Math.min(highestSeenId, minPendingId);
      const maxIncrementalPages = 10;
      let reachedHistory = false;

      for (let page = 0; page < maxIncrementalPages; page++) {
        if (signal.aborted) {
          throw new AppError('CF_API_UNAVAILABLE', 'Sync cancelled during incremental update.', 503);
        }
        const rawBatch = await this.cfClient.getUserStatus(canonicalHandle, {
          from,
          count: incrementalPageSize,
          signal,
        });
        if (rawBatch.length === 0) { reachedHistory = true; break; }

        const normBatch = normalizeCfSubmissions(rawBatch);
        // Recheck the overlap for late arrivals and revised verdicts even below the high-water mark.
        const known = new Map<number,string|null>();
        if (normBatch.length) {
          const ids=normBatch.map(s=>s.cfSubmissionId);
          for (const row of await this.repo.sql.all<{id:number;verdict:string|null}>(
            `SELECT cf_submission_id AS id,verdict FROM cf_submissions WHERE handle_lower=? AND cf_submission_id BETWEEN ? AND ?`,
            [handleLower,Math.min(...ids),Math.max(...ids)])) known.set(row.id,row.verdict);
        }
        const relevant = normBatch.filter(s=>!known.has(s.cfSubmissionId) || known.get(s.cfSubmissionId)!==s.verdict || pendingSet.has(s.cfSubmissionId));
        if (relevant.length > 0) {
          const maxId = await this.repo.upsertSubmissions(handleLower, relevant);
          if (maxId > highestSeenId) highestSeenId = maxId;
          totalNewOrUpdated += relevant.length;
          for (const sub of relevant) {
            if (!sub.verdict || sub.verdict === 'TESTING') {
              pendingSet.add(sub.cfSubmissionId);
            } else {
              pendingSet.delete(sub.cfSubmissionId);
            }
          }
        }

        const minBatchId = Math.min(...normBatch.map((s) => s.cfSubmissionId));
        if (rawBatch.length < incrementalPageSize || minBatchId <= stopThresholdId) {
          reachedHistory = true;
          break;
        }
        from += rawBatch.length;
      }

      currentState = await this.repo.saveSyncState(handleLower, {
        ...(!reachedHistory ? {backfillComplete:false,backfillNextFrom:from} : {}),
        lastSubmissionId: highestSeenId,
        pendingSubmissionIds: [...pendingSet],
        submissionsSyncedAtMs: this.nowFn(),
        lastSource: 'direct',
        lastError: null,
      });
    }

    // 4. Rebuild derived views ONLY when submissions/ratings actually changed or initial backfill just ran
    const needsRebuild = totalNewOrUpdated > 0 || ratingChanged || !initialState.backfillComplete || initialState.lastSource === 'relay';
    if (needsRebuild) {
      opts.onProgress?.({
        handle: canonicalHandle,
        phase: 'rebuilding',
        syncedSubmissions: totalNewOrUpdated,
        backfillNextFrom: currentState.backfillNextFrom,
        source: 'direct',
      });
      await this.repo.rebuildSolvedProblems(handleLower);
      await this.repo.reconcileWeeklyPlan(handleLower);
    }
    await this.repo.refreshAchievements(handleLower, this.nowFn());
    if (partialRatings) await this.repo.saveSyncState(handleLower,{lastError:'CF_RATING_INCOMPLETE'});

    opts.onProgress?.({
      handle: canonicalHandle,
      phase: 'done',
      syncedSubmissions: totalNewOrUpdated,
      backfillNextFrom: currentState.backfillNextFrom,
      source: 'direct',
    });

    return {
      handle: canonicalHandle,
      ok: true,
      source: 'direct',
      staleFallback: false,
      newSubmissionsCount: totalNewOrUpdated,
      pendingVerdictsTracked: currentState.pendingSubmissionIds.length,
      backfillComplete: currentState.backfillComplete,
      warning: partialRatings ? 'CF_RATING_INCOMPLETE' : null,
    };
  }

  private async syncViaRelayFallback(
    handle: string,
    handleLower: string,
    tz: string,
    signal: AbortSignal,
  ): Promise<SyncHandleResult> {
    if (!this.relayBaseUrl) {
      throw new AppError('CF_API_UNAVAILABLE', 'Relay fallback URL not configured.', 503);
    }

    const fetchJson = async <T>(path: string): Promise<T> => {
      const res = await this.relayFetchFn(`${this.relayBaseUrl}${path}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });
      if (!res.ok) {
        throw new AppError('CF_API_UNAVAILABLE', `Relay returned HTTP ${res.status}`, 503);
      }
      return (await res.json()) as T;
    };

    const [profileRes, ratingRes, subsRes] = await Promise.all([
      fetchJson<{ profile: CfUserProfile }>(`/api/v1/cf/profile/${encodeURIComponent(handle)}`),
      fetchJson<{ items: CfRatingChangeRecord[] }>(`/api/v1/cf/profile/${encodeURIComponent(handle)}/rating`),
      fetchJson<{ items: CfSubmissionRecord[] }>(`/api/v1/cf/profile/${encodeURIComponent(handle)}/submissions?limit=500`),
    ]);

    const nowMs = this.nowFn();
    await this.repo.saveCfProfile(profileRes.profile);
    if (ratingRes.items?.length) await this.repo.replaceRatingHistory(handleLower, ratingRes.items);
    const maxId = await this.repo.upsertSubmissions(handleLower, subsRes.items ?? []);
    await this.repo.rebuildSolvedProblems(handleLower);
    await this.repo.reconcileWeeklyPlan(handleLower);

    const prev = await this.repo.getSyncState(handleLower);
    const updated = await this.repo.saveSyncState(handleLower, {
      profileSyncedAtMs: nowMs,
      ratingSyncedAtMs: nowMs,
      submissionsSyncedAtMs: nowMs,
      lastSubmissionId: Math.max(prev.lastSubmissionId, maxId),
      backfillComplete: false,
      backfillNextFrom: 1,
      lastSource: 'relay',
      lastError: null,
    });
    await this.repo.refreshAchievements(handleLower, nowMs);

    return {
      handle: profileRes.profile.handle,
      ok: true,
      source: 'relay',
      staleFallback: false,
      newSubmissionsCount: subsRes.items?.length ?? 0,
      pendingVerdictsTracked: updated.pendingSubmissionIds.length,
      backfillComplete: updated.backfillComplete,
      warning: null,
    };
  }

  /**
   * Syncs Codeforces problemset catalog lazily directly into local SQLite (48h default TTL),
   * with automatic optional relay fallback if direct fetch is blocked.
   */
  public async syncCatalog(opts: { force?: boolean; signal?: AbortSignal } = {}): Promise<{
    ok: boolean;
    count: number;
    source: SyncSource;
    warning: string | null;
  }> {
    await this.repo.init();
    const state = await this.repo.getCatalogSyncState();
    if (this.pauseDepth) {
      return { ok: false, count: state.problemCount, source: 'cache', warning: null };
    }
    const nowMs = this.nowFn();

    if (!opts.force && state.problemCount > 0 && nowMs - state.lastSyncedAtMs < this.catalogTtlMs) {
      return { ok: true, count: state.problemCount, source: 'cache', warning: null };
    }

    if (this.activeCatalogSync) {
      return this.activeCatalogSync;
    }

    const run = (async () => {
      const prefs = await this.repo.getPreferences();
      try {
        const res = await this.cfClient.getProblemsetProblems(undefined, opts.signal);
        const normalized = normalizeProblemCatalog(res.problems, res.problemStatistics);
        const count = await this.repo.upsertProblemCatalog(normalized, 500);
        await this.repo.saveCatalogSyncState({
          lastSyncedAtMs: this.nowFn(),
          problemCount: count,
          lastSource: 'direct',
        });
        return { ok: true, count, source: 'direct' as SyncSource, warning: null };
      } catch (directErr) {
        if (prefs.relayFallbackEnabled && this.relayBaseUrl) {
          try {
            const res = await this.relayFetchFn(`${this.relayBaseUrl}/api/v1/cf/catalog?limit=500`, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              signal: opts.signal,
            });
            if (res.ok) {
              const json = (await res.json()) as { items?: CatalogProblem[] };
              const items = json.items ?? [];
              const count = await this.repo.upsertProblemCatalog(items, 500);
              await this.repo.saveCatalogSyncState({
                lastSyncedAtMs: this.nowFn(),
                problemCount: count,
                lastSource: 'relay',
              });
              return { ok: true, count, source: 'relay' as SyncSource, warning: null };
            }
          } catch {
            // fall through to cache
          }
        }
        return {
          ok: false,
          count: state.problemCount,
          source: 'cache' as SyncSource,
          warning: directErr instanceof Error ? directErr.message : 'Unable to refresh catalog.',
        };
      }
    })().finally(() => {
      this.activeCatalogSync = null;
    });

    this.activeCatalogSync = run;
    return run;
  }
}
