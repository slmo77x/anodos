import {
  getDifficultyBucket,
  getRankByOfficialName,
  getRankByRating,
  unixSecondsToLocalDate,
  type CfRatingChangeRecord,
  type CfSubmissionRecord,
  type CfUserProfile,
  type SolvedProblemRecord,
} from '@anodos/shared';
import type { CalendarAnalytics } from './calendar.js';

export type AnalyticsTimeRange = '3M' | '6M' | '1Y' | 'ALL';

export interface RatingAnalytics {
  currentRating: number | null;
  maxRating: number | null;
  officialRank: string;
  maxRank: string;
  recentRatingChange: number | null;
  contestsParticipated: number;
  bestContestRank: number | null;
  biggestGain: { contestId: number; contestName: string; delta: number } | null;
  biggestDrop: { contestId: number; contestName: string; delta: number } | null;
  positiveContestRate: number | null;
  history: Array<{
    contestId: number;
    contestName: string;
    rank: number;
    ratingUpdateTimeSeconds: number;
    oldRating: number;
    newRating: number;
    delta: number;
    isPeak: boolean;
  }>;
}

export interface ProblemAnalytics {
  uniqueSolvedCount: number;
  totalSubmissions: number;
  acceptedSubmissions: number;
  acceptanceRatePct: number | null;
  avgSolvedDifficulty: number | null;
  medianSolvedDifficulty: number | null;
  maxSolvedDifficulty: number | null;
  ratedSolvedCount: number;
  unratedSolvedCount: number;
  firstTryCleanSolves: number;
  upsolvedCount: number;
  difficultyDistribution: Array<{ bucket: number; count: number }>;
  verdictDistribution: Array<{ verdict: string; count: number; pct: number }>;
}

export interface TopicInsight {
  tag: string;
  uniqueSolved: number;
  attemptedUnsolved: number;
  avgDifficulty: number | null;
  maxDifficulty: number | null;
  lastSolvedAt: number | null;
  daysSinceLastSolved: number | null;
  /**
   * Transparent heuristic priority score (0..100) for practice guidance — higher means
   * topic deserves more training attention based on lower solve volume, attempts stuck, or staleness.
   */
  practicePriorityScore: number;
}

export interface TopicAnalytics {
  methodologyNote: string;
  topics: TopicInsight[];
  strongestTopics: TopicInsight[];
  weakestCoreTopics: TopicInsight[];
}

export interface AscentMilestoneNode {
  id: string;
  date: string;
  label: string;
  labelAr?: string;
  detail: string;
  detailAr?: string;
  category: 'start' | 'rating' | 'solving' | 'streak' | 'peak';
  elevation: number; // 0..100 normalized visual altitude
  rawValue: number;
}

export interface AscentPathVisualization {
  currentAltitude: number;
  peakAltitude: number;
  nodes: AscentMilestoneNode[];
}

const CORE_TOPICS = [
  'dp',
  'graphs',
  'greedy',
  'binary search',
  'math',
  'data structures',
  'strings',
  'trees',
  'implementation',
  'number theory',
  'two pointers',
  'dfs and similar',
] as const;

export function computeRatingAnalytics(
  profile: CfUserProfile,
  ratingHistory: CfRatingChangeRecord[],
  range: AnalyticsTimeRange = 'ALL',
  nowMs: number = Date.now(),
): RatingAnalytics {
  const sorted = [...ratingHistory].sort((a, b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds);
  const nowSec = Math.floor(nowMs / 1000);
  const cutoffSec =
    range === '3M'
      ? nowSec - 90 * 86400
      : range === '6M'
        ? nowSec - 180 * 86400
        : range === '1Y'
          ? nowSec - 365 * 86400
          : 0;

  const filtered = sorted.filter((r) => r.ratingUpdateTimeSeconds >= cutoffSec);
  const peakRating = sorted.reduce((m, r) => Math.max(m, r.newRating), 0);

  let bestRank: number | null = null;
  let biggestGain: RatingAnalytics['biggestGain'] = null;
  let biggestDrop: RatingAnalytics['biggestDrop'] = null;
  let positiveCount = 0;

  for (const r of sorted) {
    const delta = r.newRating - r.oldRating;
    if (bestRank === null || r.rank < bestRank) bestRank = r.rank;
    if (delta >= 0) positiveCount += 1;
    // Exclude initial placement contest (oldRating === 0) from surge/drop extremes
    if (r.oldRating > 0) {
      if (!biggestGain || delta > biggestGain.delta) {
        biggestGain = { contestId: r.contestId, contestName: r.contestName, delta };
      }
      if (!biggestDrop || delta < biggestDrop.delta) {
        biggestDrop = { contestId: r.contestId, contestName: r.contestName, delta };
      }
    }
  }

  const lastContest = sorted[sorted.length - 1];
  const officialRank = getRankByOfficialName(profile.rank, profile.rating).label;
  const maxRank = getRankByOfficialName(profile.maxRank, profile.maxRating).label;

  return {
    currentRating: profile.rating,
    maxRating: profile.maxRating,
    officialRank,
    maxRank,
    recentRatingChange: lastContest ? lastContest.newRating - lastContest.oldRating : null,
    contestsParticipated: sorted.length,
    bestContestRank: bestRank,
    biggestGain: biggestGain && biggestGain.delta > 0 ? biggestGain : null,
    biggestDrop: biggestDrop && biggestDrop.delta < 0 ? biggestDrop : null,
    positiveContestRate: sorted.length > 0 ? Math.round((positiveCount / sorted.length) * 100) : null,
    history: filtered.map((r) => ({
      ...r,
      delta: r.newRating - r.oldRating,
      isPeak: peakRating > 0 && r.newRating === peakRating,
    })),
  };
}

export function computeProblemAnalytics(
  solvedProblems: SolvedProblemRecord[],
  submissions: CfSubmissionRecord[],
): ProblemAnalytics {
  const bucketCounts = new Map<number, number>();
  const ratedValues: number[] = [];
  let unratedSolvedCount = 0;
  let firstTryCleanSolves = 0;
  let upsolvedCount = 0;

  for (const sp of solvedProblems) {
    if (sp.attemptsBeforeAc === 0) firstTryCleanSolves += 1;
    if (sp.isUpsolve) upsolvedCount += 1;

    const bucket = getDifficultyBucket(sp.problemRating);
    if (bucket !== null && sp.problemRating !== null) {
      ratedValues.push(sp.problemRating);
      bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
    } else {
      unratedSolvedCount += 1;
    }
  }

  ratedValues.sort((a, b) => a - b);
  const avgSolvedDifficulty =
    ratedValues.length > 0
      ? Math.round(ratedValues.reduce((s, v) => s + v, 0) / ratedValues.length)
      : null;
  const medianSolvedDifficulty =
    ratedValues.length > 0
      ? ratedValues.length % 2 === 1
        ? ratedValues[Math.floor(ratedValues.length / 2)]!
        : Math.round((ratedValues[ratedValues.length / 2 - 1]! + ratedValues[ratedValues.length / 2]!) / 2)
      : null;
  const maxSolvedDifficulty = ratedValues.length > 0 ? ratedValues[ratedValues.length - 1]! : null;

  const verdictMap = new Map<string, number>();
  let acceptedSubmissions = 0;
  for (const sub of submissions) {
    const v = sub.verdict || 'OTHER';
    verdictMap.set(v, (verdictMap.get(v) ?? 0) + 1);
    if (v === 'OK') acceptedSubmissions += 1;
  }

  const totalSubmissions = submissions.length;
  const verdictDistribution = [...verdictMap.entries()]
    .map(([verdict, count]) => ({
      verdict,
      count,
      pct: totalSubmissions > 0 ? Math.round((count / totalSubmissions) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const difficultyDistribution = [...bucketCounts.entries()]
    .map(([bucket, count]) => ({ bucket, count }))
    .sort((a, b) => a.bucket - b.bucket);

  return {
    uniqueSolvedCount: solvedProblems.length,
    totalSubmissions,
    acceptedSubmissions,
    acceptanceRatePct:
      totalSubmissions > 0 ? Math.round((acceptedSubmissions / totalSubmissions) * 1000) / 10 : null,
    avgSolvedDifficulty,
    medianSolvedDifficulty,
    maxSolvedDifficulty,
    ratedSolvedCount: ratedValues.length,
    unratedSolvedCount,
    firstTryCleanSolves,
    upsolvedCount,
    difficultyDistribution,
    verdictDistribution,
  };
}

export function computeTopicAnalytics(
  solvedProblems: SolvedProblemRecord[],
  submissions: CfSubmissionRecord[],
  userRating: number | null,
  nowMs: number = Date.now(),
): TopicAnalytics {
  const nowSec = Math.floor(nowMs / 1000);
  const solvedKeySet = new Set(solvedProblems.map((p) => p.problemKey));

  interface TagAgg {
    solvedCount: number;
    ratedSum: number;
    ratedCount: number;
    maxDifficulty: number | null;
    lastSolvedAt: number | null;
    attemptedUnsolvedKeys: Set<string>;
  }

  const tagMap = new Map<string, TagAgg>();
  const ensure = (tag: string): TagAgg => {
    let agg = tagMap.get(tag);
    if (!agg) {
      agg = {
        solvedCount: 0,
        ratedSum: 0,
        ratedCount: 0,
        maxDifficulty: null,
        lastSolvedAt: null,
        attemptedUnsolvedKeys: new Set(),
      };
      tagMap.set(tag, agg);
    }
    return agg;
  };

  for (const core of CORE_TOPICS) ensure(core);

  for (const sp of solvedProblems) {
    for (const rawTag of sp.tags) {
      const tag = rawTag.trim().toLowerCase();
      if (!tag) continue;
      const agg = ensure(tag);
      agg.solvedCount += 1;
      if (typeof sp.problemRating === 'number') {
        agg.ratedSum += sp.problemRating;
        agg.ratedCount += 1;
        agg.maxDifficulty =
          agg.maxDifficulty === null ? sp.problemRating : Math.max(agg.maxDifficulty, sp.problemRating);
      }
      if (agg.lastSolvedAt === null || sp.firstAcceptedAt > agg.lastSolvedAt) {
        agg.lastSolvedAt = sp.firstAcceptedAt;
      }
    }
  }

  for (const sub of submissions) {
    if (solvedKeySet.has(sub.problemKey)) continue;
    for (const rawTag of sub.tags) {
      const tag = rawTag.trim().toLowerCase();
      if (!tag) continue;
      ensure(tag).attemptedUnsolvedKeys.add(sub.problemKey);
    }
  }

  const targetBand = userRating && userRating > 0 ? userRating : 1200;
  const topics: TopicInsight[] = [];

  for (const [tag, agg] of tagMap.entries()) {
    const avgDifficulty = agg.ratedCount > 0 ? Math.round(agg.ratedSum / agg.ratedCount) : null;
    const daysSinceLastSolved =
      agg.lastSolvedAt !== null ? Math.max(0, Math.floor((nowSec - agg.lastSolvedAt) / 86400)) : null;

    // Transparent heuristic priority: favors core gaps, unsolved attempts, difficulty gap vs target band, and staleness
    const volumeGap = Math.max(0, 20 - agg.solvedCount) * 2.2; // up to 44
    const stuckBonus = Math.min(20, agg.attemptedUnsolvedKeys.size * 7); // up to 20
    const stalenessBonus =
      daysSinceLastSolved === null ? 16 : Math.min(16, Math.floor(daysSinceLastSolved / 5) * 2);
    const diffGap =
      avgDifficulty === null ? 15 : Math.max(0, Math.min(20, Math.round((targetBand - avgDifficulty) / 25)));
    const practicePriorityScore = Math.min(100, Math.round(volumeGap + stuckBonus + stalenessBonus + diffGap));

    topics.push({
      tag,
      uniqueSolved: agg.solvedCount,
      attemptedUnsolved: agg.attemptedUnsolvedKeys.size,
      avgDifficulty,
      maxDifficulty: agg.maxDifficulty,
      lastSolvedAt: agg.lastSolvedAt,
      daysSinceLastSolved,
      practicePriorityScore,
    });
  }

  topics.sort((a, b) => b.uniqueSolved - a.uniqueSolved || a.tag.localeCompare(b.tag));

  const strongestTopics = topics.filter((t) => t.uniqueSolved > 0).slice(0, 5);
  const coreSet = new Set<string>(CORE_TOPICS);
  const weakestCoreTopics = topics
    .filter((t) => coreSet.has(t.tag))
    .sort((a, b) => b.practicePriorityScore - a.practicePriorityScore || a.uniqueSolved - b.uniqueSolved)
    .slice(0, 5);

  return {
    methodologyNote:
      'Practice priority scores are transparent heuristics computed from unique solves, unsolved attempts, average difficulty relative to your rating, and recency — not an absolute measure of skill.',
    topics,
    strongestTopics,
    weakestCoreTopics,
  };
}

/**
 * Generates ANODOS's signature Ascent Path chronological elevation visualization
 * derived directly from the single canonical analytics computation.
 */
export function computeAscentPath(input: {
  profile: CfUserProfile;
  solvedProblems: SolvedProblemRecord[];
  ratingHistory: CfRatingChangeRecord[];
  calendar: CalendarAnalytics;
}): AscentPathVisualization {
  const nodes: AscentMilestoneNode[] = [];
  const tz = input.calendar.timezone;

  // 1. First verified solve
  const ascSolved = [...input.solvedProblems].sort((a, b) => a.firstAcceptedAt - b.firstAcceptedAt);
  if (ascSolved[0]) {
    nodes.push({
      id: 'first-solve',
      date: unixSecondsToLocalDate(ascSolved[0].firstAcceptedAt, tz),
      label: 'Base Camp',
      labelAr: 'نقطة الانطلاق',
      detail: `First verified solve (${ascSolved[0].problemKey})`,
      detailAr: `أول حل موثّق (${ascSolved[0].problemKey})`,
      category: 'start',
      elevation: 12,
      rawValue: 1,
    });
  }

  // 2. Solving count milestones
  const solveThresholds = [10, 50, 150, 500, 1000];
  for (const th of solveThresholds) {
    const nth = ascSolved[th - 1];
    if (nth) {
      nodes.push({
        id: `solved-${th}`,
        date: unixSecondsToLocalDate(nth.firstAcceptedAt, tz),
        label: `${th} Solved`,
        labelAr: `${th} مسألة`,
        detail: `Reached ${th} unique problems solved`,
        detailAr: `بلوغ ${th} مسألة فريدة محلولة`,
        category: 'solving',
        elevation: Math.min(92, 18 + Math.round(Math.log10(th) * 24)),
        rawValue: th,
      });
    }
  }

  // 3. Rating tier breakthroughs & peak rating
  const sortedRatings = [...input.ratingHistory].sort((a, b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds);
  let highestTierSeen = -1;
  let peakContest: CfRatingChangeRecord | null = null;
  for (const rc of sortedRatings) {
    if (!peakContest || rc.newRating > peakContest.newRating) peakContest = rc;
    const rank = getRankByRating(rc.newRating);
    if (rank.minRating > highestTierSeen && rc.newRating >= 1200) {
      highestTierSeen = rank.minRating;
      nodes.push({
        id: `rank-${rank.key}`,
        date: unixSecondsToLocalDate(rc.ratingUpdateTimeSeconds, tz),
        label: rank.label,
        labelAr: rank.labelAr,
        detail: `Crossed ${rc.newRating} rating in ${rc.contestName}`,
        detailAr: `تجاوز تقييم ${rc.newRating} في ${rc.contestName}`,
        category: 'rating',
        elevation: Math.min(96, Math.max(20, Math.round(((rc.newRating - 800) / 2400) * 85) + 15)),
        rawValue: rc.newRating,
      });
    }
  }

  if (peakContest) {
    nodes.push({
      id: 'peak-rating',
      date: unixSecondsToLocalDate(peakContest.ratingUpdateTimeSeconds, tz),
      label: `Peak ${peakContest.newRating}`,
      labelAr: `الذروة ${peakContest.newRating}`,
      detail: `Career peak in ${peakContest.contestName}`,
      detailAr: `أعلى تقييم في المسيرة خلال ${peakContest.contestName}`,
      category: 'peak',
      elevation: Math.min(100, Math.max(30, Math.round(((peakContest.newRating - 800) / 2400) * 85) + 18)),
      rawValue: peakContest.newRating,
    });
  }

  // 4. Longest streak ridge
  if (input.calendar.longestStreak >= 3 && input.calendar.longestStreakEnd) {
    nodes.push({
      id: 'longest-streak',
      date: input.calendar.longestStreakEnd,
      label: `${input.calendar.longestStreak}d Streak`,
      labelAr: `استمرارية ${input.calendar.longestStreak} يوم`,
      detail: `Longest verified solving streak`,
      detailAr: `أطول سلسلة أيام حل متواصلة موثّقة`,
      category: 'streak',
      elevation: Math.min(94, 24 + Math.min(65, input.calendar.longestStreak * 2)),
      rawValue: input.calendar.longestStreak,
    });
  }

  nodes.sort((a, b) => a.date.localeCompare(b.date) || a.elevation - b.elevation);

  const currentAltitude =
    input.profile.rating && input.profile.rating > 0
      ? Math.min(100, Math.max(10, Math.round(((input.profile.rating - 800) / 2400) * 85) + 15))
      : Math.min(45, 8 + Math.round(Math.sqrt(input.solvedProblems.length) * 3));

  const peakAltitude = nodes.reduce((m, n) => Math.max(m, n.elevation), currentAltitude);

  return {
    currentAltitude,
    peakAltitude,
    nodes,
  };
}

/**
 * Fair multi-factor Ascent Index for Social & Squad Leaderboards.
 * Combines difficulty-weighted solves (not raw count spam), active consistency days,
 * contest engagement, and upsolving discipline.
 */
export function computeAscentIndex(input: {
  solvedInWindow: SolvedProblemRecord[];
  activeDaysInWindow: number;
  contestsInWindow: number;
  userRating: number | null;
}): {
  score: number;
  breakdown: {
    difficultyScore: number;
    consistencyScore: number;
    upsolveScore: number;
    contestScore: number;
  };
} {
  let difficultyScore = 0;
  let upsolveCount = 0;

  for (const sp of input.solvedInWindow) {
    const rating = sp.problemRating ?? 1000;
    // Quadratic-gentle weighting: 800 -> ~10 pts, 1400 -> ~22 pts, 1800 -> ~34 pts, 2200 -> ~50 pts
    const normalized = Math.max(0.5, (rating - 600) / 400);
    difficultyScore += Math.round(normalized * normalized * 6 + 6);
    if (sp.isUpsolve) upsolveCount += 1;
  }

  const consistencyScore = input.activeDaysInWindow * 18;
  const upsolveScore = upsolveCount * 15;
  const contestScore = input.contestsInWindow * 45;

  return {
    score: difficultyScore + consistencyScore + upsolveScore + contestScore,
    breakdown: {
      difficultyScore,
      consistencyScore,
      upsolveScore,
      contestScore,
    },
  };
}
