import {
  buildCodeforcesProblemUrl,
  type CatalogProblem,
  type CfSubmissionRecord,
  type SolvedProblemRecord,
} from '@anodos/shared';
import { localizeTopicTag } from './ai-coach.js';

export interface TrainingGoalConfig {
  targetRating: number;
  dailyMinutes: number;
  trainingDays: number[]; // 0=Sun .. 6=Sat
  weakTopics: string[];
  preferredMinRating: number;
  preferredMaxRating: number;
  contestPrepGoal?: string;
  weeklySolveTarget: number;
}

export type RecommendationReasonCode =
  | 'RETRY_ATTEMPTED'
  | 'WEAK_TOPIC_GROWTH'
  | 'RATING_STRETCH'
  | 'CORE_CONSOLIDATION';

export interface RecommendedProblem {
  problemKey: string;
  contestId: number;
  problemIndex: string;
  name: string;
  rating: number | null;
  tags: string[];
  solvedCount: number;
  score: number;
  reasonCode: RecommendationReasonCode;
  reasonText: string;
  reasonTextAr: string;
  topicFocus: string;
  url: string;
}

export interface RecommendationInput {
  userRating: number | null;
  solvedProblems: SolvedProblemRecord[];
  submissions: CfSubmissionRecord[];
  catalog: CatalogProblem[];
  goal?: Partial<TrainingGoalConfig> | null;
  previouslyRecommendedKeys?: ReadonlySet<string>;
  limit?: number;
}

const DEFAULT_CORE_TAGS = ['dp', 'graphs', 'greedy', 'binary search', 'math', 'data structures', 'trees', 'strings'];

/**
 * Deterministic, testable Smart Recommendation Engine.
 * Never returns random problems: every recommendation has an auditable score and rationale
 * combining rating band, unsolved guarantee, unfinished attempts, weak topic gaps, and anti-repetition.
 */
export function computeRecommendations(input: RecommendationInput): RecommendedProblem[] {
  const solvedKeys = new Set(input.solvedProblems.map((p) => p.problemKey));
  const attemptedUnsolvedMap = new Map<string, number>();

  for (const sub of input.submissions) {
    if (solvedKeys.has(sub.problemKey)) continue;
    if (sub.verdict && !['OK','TESTING','SKIPPED','COMPILATION_ERROR'].includes(sub.verdict)) {
      attemptedUnsolvedMap.set(sub.problemKey, (attemptedUnsolvedMap.get(sub.problemKey) ?? 0) + 1);
    }
  }

  // Count solved problems per tag to detect organic weak core topics
  const solvedTagCounts = new Map<string, number>();
  for (const sp of input.solvedProblems) {
    for (const raw of sp.tags) {
      const tag = raw.trim().toLowerCase();
      solvedTagCounts.set(tag, (solvedTagCounts.get(tag) ?? 0) + 1);
    }
  }

  const organicWeakTopics = [...DEFAULT_CORE_TAGS]
    .sort((a, b) => (solvedTagCounts.get(a) ?? 0) - (solvedTagCounts.get(b) ?? 0))
    .slice(0, 3);

  const weakTopicSet = new Set<string>([
    ...(input.goal?.weakTopics ?? []).map((t) => t.trim().toLowerCase()),
    ...organicWeakTopics,
  ]);

  const baseRating = input.userRating && input.userRating > 0 ? input.userRating : 900;
  const minBand = input.goal?.preferredMinRating ?? Math.max(800, Math.min(3200, Math.floor((baseRating - 100) / 100) * 100));
  const maxBand = input.goal?.preferredMaxRating ?? Math.min(3500, Math.ceil((baseRating + 250) / 100) * 100);
  const idealRating = Math.round((minBand + maxBand) / 2);

  const scored: RecommendedProblem[] = [];

  for (const problem of input.catalog) {
    // Strictly exclude already-solved problems
    if (solvedKeys.has(problem.problemKey)) continue;
    // Skip unrated problems for structured difficulty targeting
    if (problem.rating === null) continue;

    // Allow mild flexibility around band (+150/-200) for unfinished attempts
    const failedAttempts = attemptedUnsolvedMap.get(problem.problemKey) ?? 0;
    const inBand = problem.rating >= minBand && problem.rating <= maxBand;
    const nearBand = problem.rating >= minBand - 200 && problem.rating <= maxBand + 150;
    if (!inBand && !(failedAttempts > 0 && nearBand)) continue;

    const lowerTags = problem.tags.map((t) => t.trim().toLowerCase());
    const matchedWeakTag = lowerTags.find((t) => weakTopicSet.has(t));

    // Distance score: peaks at idealRating
    const dist = Math.abs(problem.rating - idealRating);
    const bandFitScore = Math.max(0, 35 - Math.round(dist / 15));

    // Popularity / quality signal (well-tested problems with >= 500 solves)
    const qualityScore = Math.min(15, Math.round(Math.log10(Math.max(10, problem.solvedCount)) * 3.5));

    // Recency of problemset (newer contests tend to reflect modern CF style)
    const modernityScore = problem.contestId >= 1800 ? 10 : problem.contestId >= 1500 ? 6 : 2;

    // Anti-repetition penalty
    const repeatPenalty = input.previouslyRecommendedKeys?.has(problem.problemKey) ? -22 : 0;

    let bonus = 0;
    let reasonCode: RecommendationReasonCode = 'CORE_CONSOLIDATION';
    let reasonText = `Rated ${problem.rating} — consolidates speed and accuracy inside your ${minBand}–${maxBand} training band.`;
    let reasonTextAr = `بصعوبة ${problem.rating} — ترسّخ السرعة والدقة ضمن نطاق تدريبك (${minBand}–${maxBand}).`;
    let topicFocus = lowerTags[0] ?? 'general';

    if (failedAttempts > 0) {
      bonus += 38;
      reasonCode = 'RETRY_ATTEMPTED';
      reasonText = `You previously logged ${failedAttempts} unsuccessful attempt${failedAttempts > 1 ? 's' : ''} here — resolving it turns past effort into mastery.`;
      reasonTextAr = `سبق أن سجلت ${failedAttempts} محاولة غير مكتملة هنا — حلها الآن يحوّل الجهد السابق إلى إتقان حقيقي.`;
      topicFocus = matchedWeakTag ?? lowerTags[0] ?? 'upsolve';
    } else if (matchedWeakTag) {
      bonus += 26;
      reasonCode = 'WEAK_TOPIC_GROWTH';
      const solvedCnt = solvedTagCounts.get(matchedWeakTag) ?? 0;
      reasonText = `Targets focus topic "${matchedWeakTag}" at rating ${problem.rating} (${solvedCnt} solved so far).`;
      reasonTextAr = `تستهدف موضوع التركيز «${localizeTopicTag(matchedWeakTag, 'ar')}» بصعوبة ${problem.rating} (${solvedCnt} مسألة محلولة حتى الآن).`;
      topicFocus = matchedWeakTag;
    } else if (problem.rating >= baseRating + 100) {
      bonus += 16;
      reasonCode = 'RATING_STRETCH';
      const delta = problem.rating - baseRating;
      reasonText = `Stretch problem (+${delta} above current rating) to push toward your target rating.`;
      reasonTextAr = `مسألة تحدٍّ (+${delta} فوق تقييمك الحالي) لدفع مستواك نحو التقييم المستهدف.`;
    }

    const totalScore = Math.max(1, Math.round(bandFitScore + qualityScore + modernityScore + bonus + repeatPenalty));

    scored.push({
      problemKey: problem.problemKey,
      contestId: problem.contestId,
      problemIndex: problem.problemIndex,
      name: problem.name,
      rating: problem.rating,
      tags: problem.tags,
      solvedCount: problem.solvedCount,
      score: totalScore,
      reasonCode,
      reasonText,
      reasonTextAr,
      topicFocus,
      url: buildCodeforcesProblemUrl({ contestId: problem.contestId, index: problem.problemIndex }),
    });
  }

  // Sort by score descending, then apply soft topic diversity so top picks aren't 10 identical tags
  scored.sort((a, b) => b.score - a.score || b.solvedCount - a.solvedCount);

  const limit = input.limit ?? 15;
  const diverse: RecommendedProblem[] = [];
  const topicPicked = new Map<string, number>();

  for (const item of scored) {
    if (diverse.length >= limit) break;
    const count = topicPicked.get(item.topicFocus) ?? 0;
    if (count >= 3 && scored.length > limit * 2) continue;
    diverse.push(item);
    topicPicked.set(item.topicFocus, count + 1);
  }

  // Fill remainder if diversity filter skipped items
  if (diverse.length < limit) {
    const pickedKeys = new Set(diverse.map((d) => d.problemKey));
    for (const item of scored) {
      if (diverse.length >= limit) break;
      if (!pickedKeys.has(item.problemKey)) {
        diverse.push(item);
        pickedKeys.add(item.problemKey);
      }
    }
  }

  return diverse;
}
