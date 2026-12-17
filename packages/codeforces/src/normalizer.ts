import {
  buildProblemKey,
  normalizeHandle,
  type CatalogProblem,
  type CfRatingChangeRecord,
  type CfSubmissionRecord,
  type CfUserProfile,
  type SolvedProblemRecord,
} from '@anodos/shared';
import type {
  CfApiProblem,
  CfApiProblemStatistics,
  CfApiRatingChange,
  CfApiSubmission,
  CfApiUser,
} from './types.js';

export function normalizeCfUser(raw: CfApiUser, syncedAtIso: string = new Date().toISOString()): CfUserProfile {
  return {
    handle: raw.handle,
    handleLower: normalizeHandle(raw.handle),
    avatar: raw.avatar ?? null,
    titlePhoto: raw.titlePhoto ?? null,
    rating: typeof raw.rating === 'number' ? raw.rating : null,
    maxRating: typeof raw.maxRating === 'number' ? raw.maxRating : null,
    rank: raw.rank ?? null,
    maxRank: raw.maxRank ?? null,
    contribution: raw.contribution ?? 0,
    friendOfCount: raw.friendOfCount ?? 0,
    organization: raw.organization ?? null,
    country: raw.country ?? null,
    city: raw.city ?? null,
    registrationTimeSeconds: raw.registrationTimeSeconds ?? null,
    lastOnlineTimeSeconds: raw.lastOnlineTimeSeconds ?? null,
    lastSyncedAt: syncedAtIso,
    syncStatus: 'fresh',
    lastError: null,
  };
}

export function normalizeCfRatingChanges(raw: CfApiRatingChange[]): CfRatingChangeRecord[] {
  return raw
    .map((r) => ({
      contestId: r.contestId,
      contestName: r.contestName,
      rank: r.rank,
      ratingUpdateTimeSeconds: r.ratingUpdateTimeSeconds,
      oldRating: r.oldRating,
      newRating: r.newRating,
    }))
    .sort((a, b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds);
}

export function normalizeCfSubmissions(raw: CfApiSubmission[]): CfSubmissionRecord[] {
  const seen = new Set<number>();
  const out: CfSubmissionRecord[] = [];
  for (const s of raw) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const contestId = s.contestId ?? s.problem.contestId ?? null;
    const problemKey = buildProblemKey({
      contestId,
      problemsetName: s.problem.problemsetName,
      index: s.problem.index,
      name: s.problem.name,
    });
    out.push({
      cfSubmissionId: s.id,
      contestId,
      problemIndex: s.problem.index.trim().toUpperCase(),
      problemKey,
      problemName: s.problem.name,
      problemRating: typeof s.problem.rating === 'number' ? s.problem.rating : null,
      tags: Array.isArray(s.problem.tags) ? [...s.problem.tags] : [],
      verdict: s.verdict ?? 'TESTING',
      programmingLanguage: s.programmingLanguage ?? '',
      creationTimeSeconds: s.creationTimeSeconds,
      participantType: s.author?.participantType ?? 'PRACTICE',
    });
  }
  return out.sort((a, b) => b.creationTimeSeconds - a.creationTimeSeconds || b.cfSubmissionId - a.cfSubmissionId);
}

export interface CfContestSubmissionRecord extends CfSubmissionRecord {
  relativeTimeSeconds: number | null;
  passedTestCount: number | null;
  timeConsumedMillis: number | null;
  memoryConsumedBytes: number | null;
  testset: string | null;
  authorStartTimeSeconds: number | null;
}

export function normalizeCfContestSubmissions(raw: CfApiSubmission[]): CfContestSubmissionRecord[] {
  const seen = new Set<number>();
  const out: CfContestSubmissionRecord[] = [];
  for (const s of raw) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const contestId = s.contestId ?? s.problem.contestId ?? null;
    const problemKey = buildProblemKey({
      contestId,
      problemsetName: s.problem.problemsetName,
      index: s.problem.index,
      name: s.problem.name,
    });
    const rel =
      typeof s.relativeTimeSeconds === 'number' && s.relativeTimeSeconds < 2_000_000_000
        ? s.relativeTimeSeconds
        : null;
    out.push({
      cfSubmissionId: s.id,
      contestId,
      problemIndex: s.problem.index.trim().toUpperCase(),
      problemKey,
      problemName: s.problem.name,
      problemRating: typeof s.problem.rating === 'number' ? s.problem.rating : null,
      tags: Array.isArray(s.problem.tags) ? [...s.problem.tags] : [],
      verdict: s.verdict ?? 'TESTING',
      programmingLanguage: s.programmingLanguage ?? '',
      creationTimeSeconds: s.creationTimeSeconds,
      participantType: s.author?.participantType ?? 'PRACTICE',
      relativeTimeSeconds: rel,
      passedTestCount: typeof s.passedTestCount === 'number' ? s.passedTestCount : null,
      timeConsumedMillis: typeof s.timeConsumedMillis === 'number' ? s.timeConsumedMillis : null,
      memoryConsumedBytes: typeof s.memoryConsumedBytes === 'number' ? s.memoryConsumedBytes : null,
      testset: s.testset ?? null,
      authorStartTimeSeconds: typeof s.author?.startTimeSeconds === 'number' ? s.author.startTimeSeconds : null,
    });
  }
  return out.sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.cfSubmissionId - b.cfSubmissionId);
}

/**
 * Derives strictly unique solved problems from raw submission history.
 * Rules enforced:
 * - Deduplicates multiple ACCEPTED submissions on the same canonical `problemKey`.
 * - Separates attempts from unique solved counts accurately.
 * - Tracks `attemptsBeforeAc` and `totalAttempts`.
 * - Marks `isUpsolve = true` when the first AC occurred in PRACTICE mode for a contest
 *   in which the user competed (rated contest or CONTESTANT/VIRTUAL participation).
 */
export function deriveSolvedProblems(
  submissions: CfSubmissionRecord[],
  ratedContestIds: ReadonlySet<number> = new Set(),
): SolvedProblemRecord[] {
  // Sort chronologically ascending to identify exact first AC and attempts before AC
  const asc = [...submissions].sort(
    (a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.cfSubmissionId - b.cfSubmissionId,
  );

  // Determine contests where user participated as CONTESTANT or VIRTUAL (or rated history)
  const competedContests = new Set<number>(ratedContestIds);
  for (const sub of asc) {
    if (
      sub.contestId !== null &&
      (sub.participantType === 'CONTESTANT' || sub.participantType === 'VIRTUAL')
    ) {
      competedContests.add(sub.contestId);
    }
  }

  interface Agg {
    record: SolvedProblemRecord | null;
    attemptsBeforeAc: number;
    totalAttempts: number;
  }

  const map = new Map<string, Agg>();

  for (const sub of asc) {
    let agg = map.get(sub.problemKey);
    if (!agg) {
      agg = { record: null, attemptsBeforeAc: 0, totalAttempts: 0 };
      map.set(sub.problemKey, agg);
    }
    agg.totalAttempts += 1;

    if (sub.verdict === 'OK') {
      if (!agg.record) {
        const isUpsolve =
          sub.participantType === 'PRACTICE' &&
          sub.contestId !== null &&
          competedContests.has(sub.contestId);
        agg.record = {
          problemKey: sub.problemKey,
          contestId: sub.contestId,
          problemIndex: sub.problemIndex,
          problemName: sub.problemName,
          problemRating: sub.problemRating,
          tags: sub.tags,
          firstAcceptedAt: sub.creationTimeSeconds,
          firstSubmissionId: sub.cfSubmissionId,
          attemptsBeforeAc: agg.attemptsBeforeAc,
          totalAttempts: agg.totalAttempts,
          isUpsolve,
        };
      } else {
        // Keep metadata freshest if rating/tags were added later on Codeforces
        agg.record.totalAttempts = agg.totalAttempts;
        if (agg.record.problemRating === null && sub.problemRating !== null) {
          agg.record.problemRating = sub.problemRating;
        }
        if (agg.record.tags.length === 0 && sub.tags.length > 0) {
          agg.record.tags = sub.tags;
        }
      }
    } else if (!agg.record) {
      agg.attemptsBeforeAc += 1;
    } else {
      agg.record.totalAttempts = agg.totalAttempts;
    }
  }

  const solved: SolvedProblemRecord[] = [];
  for (const agg of map.values()) {
    if (agg.record) {
      agg.record.totalAttempts = agg.totalAttempts;
      solved.push(agg.record);
    }
  }

  return solved.sort((a, b) => b.firstAcceptedAt - a.firstAcceptedAt);
}

export function normalizeProblemCatalog(
  problems: CfApiProblem[],
  statistics: CfApiProblemStatistics[],
): CatalogProblem[] {
  const solvedMap = new Map<string, number>();
  for (const stat of statistics) {
    if (typeof stat.contestId === 'number') {
      solvedMap.set(`${stat.contestId}-${stat.index.trim().toUpperCase()}`, stat.solvedCount);
    }
  }

  const out: CatalogProblem[] = [];
  const seen = new Set<string>();
  for (const p of problems) {
    if (typeof p.contestId !== 'number') continue;
    const key = buildProblemKey({ contestId: p.contestId, index: p.index, name: p.name });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      problemKey: key,
      contestId: p.contestId,
      problemIndex: p.index.trim().toUpperCase(),
      name: p.name,
      rating: typeof p.rating === 'number' ? p.rating : null,
      tags: Array.isArray(p.tags) ? [...p.tags] : [],
      solvedCount: solvedMap.get(key) ?? 0,
    });
  }
  return out;
}
