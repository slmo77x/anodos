import type { CatalogProblem, CfSubmissionRecord } from '@anodos/shared';
import type { MlFeedbackEventRecord } from '@anodos/local-core';
import type { TrainingGoalConfig } from '@anodos/training';
import {
  applyMasteryOutcome,
  computeTagDecay,
  normalizeTag,
} from './elo-mastery.js';
import type { ChronologicalOutcomeExample, TopicMasteryState } from './types.js';

export interface CandidateFeatureProblem {
  problemKey: string;
  contestId: number;
  rating: number | null;
  tags: string[];
  solvedCount?: number;
}

export interface PointInTimeUserContext {
  userRating: number;
  masteries: Map<string, TopicMasteryState>;
  solvedKeys: Set<string>;
  failedAttemptCounts: Map<string, number>;
  recentTagFailures: Map<string, number>; // Recent non-AC verdict counts per tag
  recentOutcomes: number[]; // Rolling last 10 outcomes (1 or 0)
  tagFeedbackScore: Map<string, number>; // Accumulated explicit feedback sentiment per tag
  goalWeakTopics: Set<string>;
  minBand: number;
  maxBand: number;
  previouslyRecommendedKeys?: ReadonlySet<string>;
  nowSec: number;
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

export function averageTopicMastery(
  tags: string[],
  masteries: Map<string, TopicMasteryState>,
  fallbackRating: number,
): { meanMastery: number; meanUncertainty: number; maxDecay: number; minMasteryGap: number } {
  const normalized = tags.map(normalizeTag).filter(Boolean);
  if (normalized.length === 0) {
    return {
      meanMastery: fallbackRating,
      meanUncertainty: 180,
      maxDecay: 0.25,
      minMasteryGap: 0,
    };
  }
  let sumM = 0;
  let sumU = 0;
  let count = 0;
  let maxGap = -9999;

  for (const tag of normalized) {
    const state = masteries.get(tag);
    if (state) {
      sumM += state.masteryRating;
      sumU += state.uncertainty;
      maxGap = Math.max(maxGap, fallbackRating - state.masteryRating);
    } else {
      sumM += fallbackRating - 120; // Unseen tag starts slightly below overall rating
      sumU += 180;
      maxGap = Math.max(maxGap, 120);
    }
    count += 1;
  }

  return {
    meanMastery: sumM / count,
    meanUncertainty: sumU / count,
    maxDecay: 0, // computed separately with timestamp
    minMasteryGap: maxGap,
  };
}

/**
 * Extracts the strictly causal 12-dimensional bounded feature vector for a candidate problem
 * using ONLY the user's point-in-time context (strictly prior to `ctx.nowSec`).
 */
export function extractCandidateFeatures(
  problem: CandidateFeatureProblem,
  ctx: PointInTimeUserContext,
): number[] {
  const lowerTags = problem.tags.map(normalizeTag).filter(Boolean);
  const pRating = problem.rating ?? ctx.userRating;

  // 0. ratingDeltaNorm: (problemRating - userRating) / 400 in [-2, 2]
  const ratingDeltaNorm = clamp((pRating - ctx.userRating) / 400, -2, 2);

  // 1. topicMasteryDeltaNorm: (problemRating - meanTopicMastery) / 400 in [-2, 2]
  const { meanMastery, minMasteryGap } = averageTopicMastery(lowerTags, ctx.masteries, ctx.userRating);
  const topicMasteryDeltaNorm = clamp((pRating - meanMastery) / 400, -2, 2);

  // 2. weakTopicPriority in [0, 1]: higher when problem tags lag behind userRating or have few solves
  let maxWeakness = 0;
  for (const tag of lowerTags) {
    const st = ctx.masteries.get(tag);
    if (!st) {
      maxWeakness = Math.max(maxWeakness, 0.75);
    } else {
      const ratingLag = clamp((ctx.userRating - st.masteryRating) / 450, 0, 1);
      const coverageLag = clamp(1 - st.solvedCount / 12, 0, 1);
      maxWeakness = Math.max(maxWeakness, 0.65 * ratingLag + 0.35 * coverageLag);
    }
  }
  const weakTopicPriority = clamp(maxWeakness || clamp(minMasteryGap / 450, 0, 1), 0, 1);

  // 3. spacedRepetitionDecay in [0, 1]: max forgetting risk across problem tags
  let maxDecay = 0;
  for (const tag of lowerTags) {
    const st = ctx.masteries.get(tag);
    if (st && st.lastEventSec > 0) {
      maxDecay = Math.max(maxDecay, computeTagDecay(st, ctx.nowSec));
    }
  }
  const spacedRepetitionDecay = clamp(maxDecay, 0, 1);

  // 4. recentVerdictFrustration in [0, 1]: recent WA/TLE friction on matching tags
  let tagFails = 0;
  for (const tag of lowerTags) {
    tagFails += ctx.recentTagFailures.get(tag) ?? 0;
  }
  const recentVerdictFrustration = clamp(tagFails / 6, 0, 1);

  // 5. attemptedUnsolvedBonus: 1 if previously attempted & unsolved, else 0
  const attemptedUnsolvedBonus =
    !ctx.solvedKeys.has(problem.problemKey) && (ctx.failedAttemptCounts.get(problem.problemKey) ?? 0) > 0
      ? 1
      : 0;

  // 6. recentMomentum in [-1, 1]: centered rolling success rate over last 10 events
  let recentMomentum = 0;
  if (ctx.recentOutcomes.length > 0) {
    const mean = ctx.recentOutcomes.reduce((a, b) => a + b, 0) / ctx.recentOutcomes.length;
    recentMomentum = clamp((mean - 0.5) * 2, -1, 1);
  }

  // 7. goalTopicAlignment: 1 if problem matches explicit user goal weakTopics
  const goalTopicAlignment = lowerTags.some((t) => ctx.goalWeakTopics.has(t)) ? 1 : 0;

  // 8. goalBandAlignment in [0, 1]: 1 inside [minBand, maxBand], decays linearly outside
  let goalBandAlignment = 0;
  if (pRating >= ctx.minBand && pRating <= ctx.maxBand) {
    goalBandAlignment = 1;
  } else {
    const distOut = pRating < ctx.minBand ? ctx.minBand - pRating : pRating - ctx.maxBand;
    goalBandAlignment = clamp(1 - distOut / 400, 0, 1);
  }

  // 9. difficultySweetSpot in [0, 1]: Gaussian centered at ZPD (meanMastery + 100)
  const zpdTarget = meanMastery + 100;
  const zpdDiff = pRating - zpdTarget;
  const difficultySweetSpot = Math.exp(-(zpdDiff * zpdDiff) / (2 * 220 * 220));

  // 10. feedbackAffinity in [-1, 1]: explicit local feedback affinity for these tags
  let fbSum = 0;
  let fbCount = 0;
  for (const tag of lowerTags) {
    const score = ctx.tagFeedbackScore.get(tag);
    if (score !== undefined) {
      fbSum += score;
      fbCount += 1;
    }
  }
  const feedbackAffinity = fbCount > 0 ? clamp(Math.tanh(fbSum / (fbCount * 2)), -1, 1) : 0;

  // 11. noveltyScore in [0, 1]: penalizes recently recommended keys, rewards modern popular problems
  const isRepeat = ctx.previouslyRecommendedKeys?.has(problem.problemKey) ?? false;
  const modernity = problem.contestId >= 1800 ? 0.55 : problem.contestId >= 1400 ? 0.35 : 0.15;
  const quality = clamp(Math.log10(Math.max(10, problem.solvedCount ?? 1000)) / 5, 0, 0.45);
  const noveltyScore = clamp((isRepeat ? 0.05 : 1) * (modernity + quality), 0, 1);

  return [
    Number(ratingDeltaNorm.toFixed(4)),
    Number(topicMasteryDeltaNorm.toFixed(4)),
    Number(weakTopicPriority.toFixed(4)),
    Number(spacedRepetitionDecay.toFixed(4)),
    Number(recentVerdictFrustration.toFixed(4)),
    attemptedUnsolvedBonus,
    Number(recentMomentum.toFixed(4)),
    goalTopicAlignment,
    Number(goalBandAlignment.toFixed(4)),
    Number(difficultySweetSpot.toFixed(4)),
    Number(feedbackAffinity.toFixed(4)),
    Number(noveltyScore.toFixed(4)),
  ];
}

/**
 * Builds the strictly chronological, zero-future-leakage training stream from submissions + explicit feedback.
 * At every event `k`, features are extracted ONLY from events `0 .. k-1` (strictly earlier timestamps),
 * and the running Elo mastery + context are mutated ONLY AFTER extracting `x_k`.
 */
export function buildCausalTrainingStream(input: {
  userRating: number | null;
  submissions: CfSubmissionRecord[];
  feedbackEvents: MlFeedbackEventRecord[];
  goal?: Partial<TrainingGoalConfig> | null;
  ratingHistory?: import('@anodos/shared').CfRatingChangeRecord[];
  cutoffSec?: number;
}): {
  examples: ChronologicalOutcomeExample[];
  finalContext: PointInTimeUserContext;
} {
  const cutoff = input.cutoffSec ?? Number.POSITIVE_INFINITY;
  const baseRating = input.userRating && input.userRating > 0 ? input.userRating : 1000;
  const minBand = input.goal?.preferredMinRating ?? Math.max(800, Math.floor((baseRating - 100) / 100) * 100);
  const maxBand = input.goal?.preferredMaxRating ?? Math.min(3500, Math.ceil((baseRating + 250) / 100) * 100);

  const ctx: PointInTimeUserContext = {
    userRating: baseRating,
    masteries: new Map(),
    solvedKeys: new Set(),
    failedAttemptCounts: new Map(),
    recentTagFailures: new Map(),
    recentOutcomes: [],
    tagFeedbackScore: new Map(),
    goalWeakTopics: new Set((input.goal?.weakTopics ?? []).map(normalizeTag).filter(Boolean)),
    minBand,
    maxBand,
    nowSec: 0,
  };

  type RawEvent =
    | { kind: 'sub'; timestampSec: number; seq: number; sub: CfSubmissionRecord }
    | { kind: 'fb'; timestampSec: number; seq: number; fb: MlFeedbackEventRecord };

  const events: RawEvent[] = [];
  for (let i = 0; i < input.submissions.length; i++) {
    const s = input.submissions[i]!;
    if (s.creationTimeSeconds < cutoff) {
      events.push({ kind: 'sub', timestampSec: s.creationTimeSeconds, seq: s.cfSubmissionId, sub: s });
    }
  }
  for (let i = 0; i < input.feedbackEvents.length; i++) {
    const fb = input.feedbackEvents[i]!;
    if (fb.createdAtSec < cutoff) {
      events.push({ kind: 'fb', timestampSec: fb.createdAtSec, seq: 900_000_000 + i, fb });
    }
  }

  events.sort((a, b) => a.timestampSec - b.timestampSec || a.seq - b.seq);

  const examples: ChronologicalOutcomeExample[] = [];
  const emittedNegativeForProblem = new Set<string>();

  const pushRecentOutcome = (val: 0 | 1) => {
    ctx.recentOutcomes.push(val);
    if (ctx.recentOutcomes.length > 10) ctx.recentOutcomes.shift();
  };

  const history=[...(input.ratingHistory ?? [])].sort((a,b)=>a.ratingUpdateTimeSeconds-b.ratingUpdateTimeSeconds);
  let cursor=0;
  if(input.ratingHistory) ctx.goalWeakTopics.clear();
  for (const ev of events) {
    if(input.ratingHistory){
      while(cursor<history.length && history[cursor]!.ratingUpdateTimeSeconds<ev.timestampSec) cursor++;
      // No modern profile or goal information is available before the first rating update.
      ctx.userRating=history[cursor-1]?.newRating ?? 1000;
      ctx.minBand=Math.max(800,ctx.userRating-100);
      ctx.maxBand=Math.min(3500,ctx.userRating+250);
    }
    ctx.nowSec = ev.timestampSec;

    if (ev.kind === 'sub') {
      const sub = ev.sub;
      if (ctx.solvedKeys.has(sub.problemKey)) continue;

      if (sub.verdict === 'OK') {
        const priorFails = ctx.failedAttemptCounts.get(sub.problemKey) ?? 0;
        // Extract features BEFORE mutating state with this solve!
        const fv = extractCandidateFeatures(
          {
            problemKey: sub.problemKey,
            contestId: sub.contestId ?? 1500,
            rating: sub.problemRating,
            tags: sub.tags,
          },
          ctx,
        );

        // A later acceptance is a solve. Friction is already captured by attempts and mastery.
        const label = 1 as const;
        if (sub.problemRating !== null && sub.tags.length > 0) {
          examples.push({
            problemKey: sub.problemKey,
            problemRating: sub.problemRating,
            tags: sub.tags,
            timestampSec: sub.creationTimeSeconds,
            outcomeLabel: label,
            source: 'submission',
            featureVector: fv,
          });
        }

        // Now apply strictly post-observation state updates
        ctx.solvedKeys.add(sub.problemKey);
        applyMasteryOutcome(ctx.masteries, {
          tags: sub.tags,
          problemRating: sub.problemRating,
          outcomeScore: priorFails <= 1 ? 1.0 : priorFails <= 3 ? 0.82 : 0.7,
          solved: true,
          timestampSec: sub.creationTimeSeconds,
          priorRating: ctx.userRating,
        });
        pushRecentOutcome(label);
        for (const tag of sub.tags.map(normalizeTag)) {
          const prev = ctx.recentTagFailures.get(tag) ?? 0;
          if (prev > 0) ctx.recentTagFailures.set(tag, Math.max(0, prev - 1));
        }
      } else if (sub.verdict && sub.verdict !== 'TESTING' && sub.verdict !== 'SKIPPED' && sub.verdict !== 'COMPILATION_ERROR') {
        const nextFails = (ctx.failedAttemptCounts.get(sub.problemKey) ?? 0) + 1;
        // On 2nd failed attempt without solve, record an unproductive/too-hard outcome BEFORE updating mastery
        if (nextFails === 2 && !emittedNegativeForProblem.has(sub.problemKey)) {
          emittedNegativeForProblem.add(sub.problemKey);
          const fv = extractCandidateFeatures(
            {
              problemKey: sub.problemKey,
              contestId: sub.contestId ?? 1500,
              rating: sub.problemRating,
              tags: sub.tags,
            },
            ctx,
          );
          if (sub.problemRating !== null && sub.tags.length > 0) {
            examples.push({
              problemKey: sub.problemKey,
              problemRating: sub.problemRating,
              tags: sub.tags,
              timestampSec: sub.creationTimeSeconds,
              outcomeLabel: 0,
              source: 'submission',
              featureVector: fv,
            });
          }
          applyMasteryOutcome(ctx.masteries, {
            tags: sub.tags,
            problemRating: sub.problemRating,
            outcomeScore: 0.15,
            solved: false,
            timestampSec: sub.creationTimeSeconds,
            priorRating: ctx.userRating,
          });
          pushRecentOutcome(0);
        }

        ctx.failedAttemptCounts.set(sub.problemKey, nextFails);
        for (const tag of sub.tags.map(normalizeTag)) {
          ctx.recentTagFailures.set(tag, Math.min(8, (ctx.recentTagFailures.get(tag) ?? 0) + 1));
        }
      }
    } else {
      // Explicit local user feedback event
      const fb = ev.fb;
      // A bookmark signals interest. Perceived difficulty is handled by the ranking policy,
      // never as another verdict on the same submission.
      if (fb.eventType === 'bookmarked') {
        for (const tag of fb.tags.map(normalizeTag)) ctx.tagFeedbackScore.set(tag, 1);
      }
    }
  }

  if(input.ratingHistory && Number.isFinite(cutoff)){
    ctx.userRating=history.filter(h=>h.ratingUpdateTimeSeconds<cutoff).at(-1)?.newRating ?? 1000;
    ctx.minBand=Math.max(800,ctx.userRating-100);
    ctx.maxBand=Math.min(3500,ctx.userRating+250);
  }
  return { examples, finalContext: ctx };
}

export function catalogProblemToCandidate(p: CatalogProblem): CandidateFeatureProblem {
  return {
    problemKey: p.problemKey,
    contestId: p.contestId,
    rating: p.rating,
    tags: p.tags,
    solvedCount: p.solvedCount,
  };
}
