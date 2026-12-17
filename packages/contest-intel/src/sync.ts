import {
  buildProblemKey,
  normalizeHandle,
  type CfRatingChangeRecord,
  type CfSubmissionRecord,
} from '@anodos/shared';
import {
  CodeforcesClient,
  normalizeCfContestSubmissions,
  type CfApiStandingsResult,
} from '@anodos/codeforces';
import type { AnodosLocalRepository } from '@anodos/local-core';
import { analyzeContestPerformance } from './analyze.js';
import { applyContestOutcomesToMasteries } from './ml-bridge.js';
import { mineCrossContestPatterns } from './patterns.js';
import { ContestIntelStore } from './store.js';
import { PUBLIC_SCHEDULE_TTL_MS, type PublicContestSchedule } from './public-schedule.js';
import type {
  ContestAnalysis,
  ContestMetaRecord,
  ContestProblemMeta,
  ContestSubmissionEvent,
  CrossContestPatternReport,
} from './types.js';

export interface ContestSyncSummary {
  handle: string;
  analyzed: number;
  updated: number;
  pending: number;
  failed: number;
  skipped: number;
  analyses: ContestAnalysis[];
  patternReport: CrossContestPatternReport;
}

export interface ContestIntelSyncOptions {
  store: ContestIntelStore;
  cfClient?: CodeforcesClient;
  contestListTtlMs?: number;
  nowFn?: () => number;
}

function baseSubToContestEvent(sub: CfSubmissionRecord): ContestSubmissionEvent | null {
  if (sub.contestId === null) return null;
  return {
    cfSubmissionId: sub.cfSubmissionId,
    contestId: sub.contestId,
    problemIndex: sub.problemIndex,
    problemKey: sub.problemKey,
    problemName: sub.problemName,
    problemRating: sub.problemRating,
    tags: sub.tags,
    verdict: sub.verdict,
    programmingLanguage: sub.programmingLanguage,
    creationTimeSeconds: sub.creationTimeSeconds,
    relativeTimeSeconds: null,
    participantType: sub.participantType,
    passedTestCount: null,
    timeConsumedMillis: null,
    memoryConsumedBytes: null,
  };
}

function inferCandidateContestIds(
  ratingHistory: readonly CfRatingChangeRecord[],
  submissions: readonly CfSubmissionRecord[],
): number[] {
  const contestTimestamps = new Map<number, number>();
  for (const r of ratingHistory) {
    contestTimestamps.set(r.contestId, Math.max(contestTimestamps.get(r.contestId) ?? 0, r.ratingUpdateTimeSeconds));
  }
  for (const s of submissions) {
    if (s.contestId === null) continue;
    const pType = (s.participantType || 'PRACTICE').toUpperCase();
    if (pType === 'CONTESTANT' || pType === 'VIRTUAL' || pType === 'OUT_OF_COMPETITION') {
      contestTimestamps.set(s.contestId, Math.max(contestTimestamps.get(s.contestId) ?? 0, s.creationTimeSeconds));
    }
  }
  return [...contestTimestamps.entries()]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .map(([cid]) => cid);
}

/**
 * Budgeted, resumable, Local-First Contest Intelligence Sync Service.
 * 1. `analyzeFromLocalRepo()` works 100% OFFLINE in milliseconds from already-synced
 *    `cf_rating_history`, `cf_submissions`, and `cf_problem_catalog` rows!
 * 2. `syncContests()` enriches recent contests via official Codeforces endpoints
 *    (`contest.list`, `contest.standings`, `contest.status`), respecting rate limits,
 *    private/unavailable standings, exponential backoff, AbortSignal cancellation,
 *    and phased PENDING -> READY -> UPDATED in-place transitions.
 */
export class ContestIntelSync {
  private readonly store: ContestIntelStore;
  private readonly cfClient: CodeforcesClient | null;
  private readonly contestListTtlMs: number;
  private readonly nowFn: () => number;
  private scheduleRefresh: Promise<PublicContestSchedule | null> | null = null;
  private lastScheduleAttemptMs: number | null = null;

  constructor(options: ContestIntelSyncOptions) {
    this.store = options.store;
    this.cfClient = options.cfClient ?? null;
    this.contestListTtlMs = options.contestListTtlMs ?? PUBLIC_SCHEDULE_TTL_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public async refreshPublicSchedule(signal?: AbortSignal, force = false): Promise<PublicContestSchedule | null> {
    const cached = await this.store.getPublicSchedule();
    const now = this.nowFn();
    if (!this.cfClient || signal?.aborted) return cached;
    if (this.scheduleRefresh) return this.scheduleRefresh;
    if (!force && cached && now - cached.fetchedAtMs < this.contestListTtlMs) return cached;
    if (this.lastScheduleAttemptMs !== null && now - this.lastScheduleAttemptMs < 60_000) return cached;

    const client = this.cfClient;
    this.lastScheduleAttemptMs = now;
    this.scheduleRefresh = (async () => {
      try {
        const contests = await client.getContestList(false, signal);
        if (signal?.aborted || !Array.isArray(contests)) return cached;
        const fetchedAt = this.nowFn();
        const updatedAt = new Date(fetchedAt).toISOString();
        await this.store.upsertContestMetaList(contests.slice(0, 1500).map((contest) => ({
          contestId: contest.id,
          name: contest.name,
          type: contest.type,
          phase: contest.phase,
          durationSeconds: contest.durationSeconds,
          startTimeSeconds: contest.startTimeSeconds ?? null,
          updatedAt,
        })), fetchedAt);
        return await this.store.getPublicSchedule();
      } catch {
        return cached;
      }
    })();
    try {
      return await this.scheduleRefresh;
    } finally {
      this.scheduleRefresh = null;
    }
  }

  /**
   * 100% Local / Offline instant contest analysis built purely from local SQLite tables.
   * Ensures Contests tab has rich data immediately even with zero internet or slow 3G.
   */
  public async analyzeFromLocalRepo(
    repo: AnodosLocalRepository,
    handle: string,
    opts: { maxContests?: number } = {},
  ): Promise<ContestSyncSummary> {
    await this.store.init();
    const handleLower = normalizeHandle(handle);
    const nowSec = Math.floor(this.nowFn() / 1000);
    const [profile, ratingHistory, submissions, existingMasteries] = await Promise.all([
      repo.getCfProfile(handleLower),
      repo.getRatingHistory(handleLower),
      repo.getSubmissions(handleLower),
      repo.getMlTopicMasteries(handleLower),
    ]);

    const ratingByContest = new Map<number, CfRatingChangeRecord>();
    for (const r of ratingHistory) ratingByContest.set(r.contestId, r);

    const subsByContest = new Map<number, CfSubmissionRecord[]>();
    for (const s of submissions) {
      if (s.contestId === null) continue;
      const list = subsByContest.get(s.contestId) ?? [];
      list.push(s);
      subsByContest.set(s.contestId, list);
    }

    const candidateIds = inferCandidateContestIds(ratingHistory, submissions).slice(0, opts.maxContests ?? 30);
    let analyzed = 0;
    let updated = 0;
    let pending = 0;
    let skipped = 0;

    for (const contestId of candidateIds) {
      const existing = await this.store.getContestAnalysis(handleLower, contestId);
      const storedMeta = await this.store.getContestMeta(contestId);
      const storedProblems = await this.store.getContestProblems(contestId);
      const storedDetailedSubs = await this.store.getContestSubmissions(handleLower, contestId);

      // Merge detailed submissions with base submissions from user.status
      const subMap = new Map<number, ContestSubmissionEvent>();
      for (const s of subsByContest.get(contestId) ?? []) {
        const ev = baseSubToContestEvent(s);
        if (ev) subMap.set(ev.cfSubmissionId, ev);
      }
      for (const ds of storedDetailedSubs) {
        subMap.set(ds.cfSubmissionId, ds);
      }
      const mergedSubs = [...subMap.values()];

      // Also pull catalog problems for this contest if standings problems weren't cached yet
      let problems: ContestProblemMeta[] = storedProblems;
      if (problems.length === 0) {
        const catRows = await repo.sql.all<Record<string, unknown>>(
          'SELECT * FROM cf_problem_catalog WHERE contest_id = ? ORDER BY problem_index ASC',
          [contestId],
        );
        problems = catRows.map((r) => ({
          contestId,
          problemIndex: String(r.problem_index),
          problemKey: String(r.problem_key),
          name: String(r.name),
          problemRating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
          tags: typeof r.tags_json === 'string' ? (JSON.parse(r.tags_json) as string[]) : [],
          points: null,
        }));
      }

      const ratingChange = ratingByContest.get(contestId) ?? null;
      const contestMeta: ContestMetaRecord = storedMeta ?? {
        contestId,
        name: ratingChange?.contestName ?? `Codeforces Contest #${contestId}`,
        type: 'CF',
        phase: 'FINISHED',
        durationSeconds: 7200,
        startTimeSeconds: ratingChange
          ? ratingChange.ratingUpdateTimeSeconds - 7200
          : mergedSubs[0]?.creationTimeSeconds ?? null,
        updatedAt: new Date(nowSec * 1000).toISOString(),
      };

      // Pre-contest rating fallback from most recent prior rated contest
      const priorRated = ratingHistory
        .filter((r) => r.contestId !== contestId && r.ratingUpdateTimeSeconds < (contestMeta.startTimeSeconds ?? nowSec))
        .slice(-1)[0];

      const result = analyzeContestPerformance({
        handle: handleLower,
        contest: contestMeta,
        problems,
        submissions: mergedSubs,
        ratingChange,
        preContestUserRatingFallback: priorRated?.newRating ?? profile?.rating ?? null,
        standingsRank: existing?.rank ?? null,
        standingsAvailable: existing?.standingsAvailable ?? storedProblems.length > 0,
        previous: existing
          ? {
              analysisState: existing.analysisState,
              analysisVersion: existing.analysisVersion,
              inputFingerprint: existing.inputFingerprint,
            }
          : null,
        nowSec,
      });

      if (existing && existing.inputFingerprint === result.inputFingerprint && existing.analysisState === result.analysisState) {
        skipped += 1;
      } else {
        await this.store.saveContestAnalysis(result);
        if (result.analysisState === 'updated') updated += 1;
        else if (result.analysisState === 'pending') pending += 1;
        else analyzed += 1;
      }
    }

    const allAnalyses = await this.store.listContestAnalyses(handleLower, 60);
    const patternReport = mineCrossContestPatterns(allAnalyses, {
      handle: handleLower,
      cutoffTimeSeconds: nowSec,
      currentUserRating: profile?.rating ?? null,
    });
    await this.store.savePatternSnapshot(patternReport);

    // Sync contest outcomes back into @anodos/ml topic masteries when new analyses arrived
    if (analyzed > 0 || updated > 0) {
      const { updatedMasteries } = applyContestOutcomesToMasteries({
        handle: handleLower,
        analyses: allAnalyses,
        initialMasteries: existingMasteries,
        priorRating: profile?.rating ?? 1400,
        cutoffTimeSeconds: nowSec,
      });
      if (updatedMasteries.length > 0) {
        await repo.saveMlTopicMasteries(handleLower, updatedMasteries);
      }
    }

    return {
      handle: handleLower,
      analyzed,
      updated,
      pending,
      failed: 0,
      skipped,
      analyses: allAnalyses,
      patternReport,
    };
  }

  /**
   * Budgeted remote enrichment via official Codeforces endpoints:
   * - Shares the cached public schedule with the app's contest display.
   * - Fetches `contest.standings` (with `handles=[handle]&showUnofficial=true`) & `contest.status`
   *   for up to `maxRemoteContestsPerPass` recent or pending contests (newest first).
   * - Gracefully falls back when standings are private/restricted or CF API is unreachable,
   *   persisting exponential retry backoff per contest.
   */
  public async syncContests(
    repo: AnodosLocalRepository,
    handle: string,
    opts: {
      maxRemoteContestsPerPass?: number;
      forceRefreshContestIds?: number[];
      signal?: AbortSignal;
      localSummary?: ContestSyncSummary;
    } = {},
  ): Promise<ContestSyncSummary> {
    await this.store.init();
    const handleLower = normalizeHandle(handle);
    const nowMs = this.nowFn();
    const nowSec = Math.floor(nowMs / 1000);

    // Step 1: Always ensure local baseline analyses exist immediately
    const localSummary = opts.localSummary ?? await this.analyzeFromLocalRepo(repo, handleLower);
    if (!this.cfClient || opts.signal?.aborted) {
      return localSummary;
    }

    await this.refreshPublicSchedule(opts.signal);

    const [profile, ratingHistory, submissions, existingMasteries] = await Promise.all([
      repo.getCfProfile(handleLower),
      repo.getRatingHistory(handleLower),
      repo.getSubmissions(handleLower),
      repo.getMlTopicMasteries(handleLower),
    ]);

    const ratingByContest = new Map<number, CfRatingChangeRecord>();
    for (const r of ratingHistory) ratingByContest.set(r.contestId, r);

    const subsByContest = new Map<number, CfSubmissionRecord[]>();
    for (const s of submissions) {
      if (s.contestId === null) continue;
      const list = subsByContest.get(s.contestId) ?? [];
      list.push(s);
      subsByContest.set(s.contestId, list);
    }

    const forceSet = new Set(opts.forceRefreshContestIds ?? []);
    const candidates = inferCandidateContestIds(ratingHistory, submissions);
    const budget = opts.maxRemoteContestsPerPass ?? 5;

    let analyzed = localSummary.analyzed;
    let updated = localSummary.updated;
    let pending = localSummary.pending;
    let failed = 0;
    let skipped = localSummary.skipped;
    let remoteFetched = 0;

    for (const contestId of candidates) {
      if (opts.signal?.aborted || remoteFetched >= budget) break;

      const existing = await this.store.getContestAnalysis(handleLower, contestId);
      const fetchState = await this.store.getFetchState(handleLower, contestId);

      // Skip already-enriched finalized contests unless forced or pending/missing ratings/tags
      const needsEnrichment =
        forceSet.has(contestId) ||
        !existing ||
        existing.analysisState === 'pending' ||
        existing.hasMissingProblemRatings ||
        existing.hasMissingProblemTags ||
        !fetchState;

      if (!needsEnrichment) {
        skipped += 1;
        continue;
      }

      // Respect exponential backoff on failed contests
      if (!forceSet.has(contestId) && fetchState && fetchState.nextRetryAtMs > nowMs) {
        skipped += 1;
        continue;
      }

      remoteFetched += 1;
      let standingsResult: CfApiStandingsResult | null = null;
      let standingsAvailable = true;
      let fetchError: string | null = null;

      try {
        standingsResult = await this.cfClient.getContestStandings(contestId, {
          handles: [profile?.handle ?? handle],
          showUnofficial: true,
          signal: opts.signal,
        });
      } catch (err) {
        if (opts.signal?.aborted) break;
        const msg = err instanceof Error ? err.message : 'Unable to fetch contest standings';
        // Private/restricted/unavailable standings are common for gym/mashup rounds: fall back gracefully
        standingsAvailable = false;
        fetchError = msg;
      }

      let remoteSubs: ContestSubmissionEvent[] = [];
      try {
        const rawStatus = await this.cfClient.getContestStatus(contestId, {
          handle: profile?.handle ?? handle,
          from: 1,
          count: 200,
          signal: opts.signal,
        });
        remoteSubs = normalizeCfContestSubmissions(rawStatus)
          .filter((s) => s.contestId !== null)
          .map((s) => ({
            cfSubmissionId: s.cfSubmissionId,
            contestId: s.contestId!,
            problemIndex: s.problemIndex,
            problemKey: s.problemKey,
            problemName: s.problemName,
            problemRating: s.problemRating,
            tags: s.tags,
            verdict: s.verdict,
            programmingLanguage: s.programmingLanguage,
            creationTimeSeconds: s.creationTimeSeconds,
            relativeTimeSeconds: s.relativeTimeSeconds,
            participantType: s.participantType,
            passedTestCount: s.passedTestCount,
            timeConsumedMillis: s.timeConsumedMillis,
            memoryConsumedBytes: s.memoryConsumedBytes,
          }));
        if (remoteSubs.length > 0) {
          await this.store.upsertContestSubmissions(handleLower, remoteSubs);
        }
      } catch (err) {
        if (opts.signal?.aborted) break;
        if (!fetchError) {
          fetchError = err instanceof Error ? err.message : 'Unable to fetch contest status';
        }
      }

      if (!standingsResult && remoteSubs.length === 0 && fetchError) {
        failed += 1;
        const failures = (fetchState?.failureCount ?? 0) + 1;
        const backoffMs = Math.min(24 * 60 * 60_000, 5 * 60_000 * Math.pow(2, failures - 1));
        await this.store.saveFetchState({
          handleLower,
          contestId,
          lastAttemptAtMs: nowMs,
          failureCount: failures,
          nextRetryAtMs: nowMs + backoffMs,
          standingsAvailable: false,
          lastError: fetchError,
        });
        continue;
      }

      // Persist enriched contest metadata & problems
      let contestMeta = await this.store.getContestMeta(contestId);
      let problems = await this.store.getContestProblems(contestId);
      let standingsRank: number | null = null;

      if (standingsResult) {
        contestMeta = {
          contestId: standingsResult.contest.id,
          name: standingsResult.contest.name,
          type: standingsResult.contest.type,
          phase: standingsResult.contest.phase,
          durationSeconds: standingsResult.contest.durationSeconds,
          startTimeSeconds: standingsResult.contest.startTimeSeconds ?? null,
          updatedAt: new Date(nowMs).toISOString(),
        };
        await this.store.upsertContestMetaList([contestMeta]);

        problems = standingsResult.problems.map((p) => {
          const idx = p.index.trim().toUpperCase();
          return {
            contestId,
            problemIndex: idx,
            problemKey: buildProblemKey({ contestId, index: idx, name: p.name }),
            name: p.name,
            problemRating: typeof p.rating === 'number' ? p.rating : null,
            tags: Array.isArray(p.tags) ? [...p.tags] : [],
            points: typeof p.points === 'number' ? p.points : null,
          };
        });
        await this.store.upsertContestProblems(contestId, problems);

        const officialRow =
          standingsResult.rows.find((r) => r.party.participantType === 'CONTESTANT') ??
          standingsResult.rows[0];
        if (officialRow && officialRow.rank > 0) {
          standingsRank = officialRow.rank;
        }
      }

      // Merge remote detailed submissions with locally stored user.status submissions
      const subMap = new Map<number, ContestSubmissionEvent>();
      for (const s of subsByContest.get(contestId) ?? []) {
        const ev = baseSubToContestEvent(s);
        if (ev) subMap.set(ev.cfSubmissionId, ev);
      }
      for (const ds of await this.store.getContestSubmissions(handleLower, contestId)) {
        subMap.set(ds.cfSubmissionId, ds);
      }
      for (const rs of remoteSubs) {
        subMap.set(rs.cfSubmissionId, rs);
      }
      const mergedSubs = [...subMap.values()];

      const ratingChange = ratingByContest.get(contestId) ?? null;
      const finalMeta: ContestMetaRecord = contestMeta ?? {
        contestId,
        name: ratingChange?.contestName ?? `Codeforces Contest #${contestId}`,
        type: 'CF',
        phase: 'FINISHED',
        durationSeconds: 7200,
        startTimeSeconds: ratingChange ? ratingChange.ratingUpdateTimeSeconds - 7200 : null,
        updatedAt: new Date(nowMs).toISOString(),
      };
      const priorRated = ratingHistory
        .filter((r) => r.contestId !== contestId && r.ratingUpdateTimeSeconds < (finalMeta.startTimeSeconds ?? nowSec))
        .slice(-1)[0];

      const result = analyzeContestPerformance({
        handle: handleLower,
        contest: finalMeta,
        problems,
        submissions: mergedSubs,
        ratingChange,
        preContestUserRatingFallback: priorRated?.newRating ?? profile?.rating ?? null,
        standingsRank,
        standingsAvailable,
        previous: existing
          ? {
              analysisState: existing.analysisState,
              analysisVersion: existing.analysisVersion,
              inputFingerprint: existing.inputFingerprint,
            }
          : null,
        nowSec,
      });

      await this.store.saveContestAnalysis(result);
      await this.store.saveFetchState({
        handleLower,
        contestId,
        lastAttemptAtMs: nowMs,
        failureCount: 0,
        nextRetryAtMs: result.isPreliminary ? nowMs + 6 * 60 * 60_000 : nowMs + 7 * 24 * 60 * 60_000,
        standingsAvailable,
        lastError: fetchError,
      });

      if (result.analysisState === 'updated') updated += 1;
      else if (result.analysisState === 'pending') pending += 1;
      else analyzed += 1;
    }

    const allAnalyses = await this.store.listContestAnalyses(handleLower, 60);
    const patternReport = mineCrossContestPatterns(allAnalyses, {
      handle: handleLower,
      cutoffTimeSeconds: nowSec,
      currentUserRating: profile?.rating ?? null,
    });
    await this.store.savePatternSnapshot(patternReport);

    const { updatedMasteries } = applyContestOutcomesToMasteries({
      handle: handleLower,
      analyses: allAnalyses,
      initialMasteries: existingMasteries,
      priorRating: profile?.rating ?? 1400,
      cutoffTimeSeconds: nowSec,
    });
    if (updatedMasteries.length > 0) {
      await repo.saveMlTopicMasteries(handleLower, updatedMasteries);
    }

    return {
      handle: handleLower,
      analyzed,
      updated,
      pending,
      failed,
      skipped,
      analyses: allAnalyses,
      patternReport,
    };
  }
}
