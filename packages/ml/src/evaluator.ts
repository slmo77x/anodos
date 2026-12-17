import type { CatalogProblem, CfSubmissionRecord, SolvedProblemRecord } from '@anodos/shared';
import type { MlFeedbackEventRecord } from '@anodos/local-core';
import { computeRecommendations, type TrainingGoalConfig } from '@anodos/training';
import {
  applyMasteryOutcome,
  normalizeTag,
} from './elo-mastery.js';
import {
  buildCausalTrainingStream,
  catalogProblemToCandidate,
  extractCandidateFeatures,
  type PointInTimeUserContext,
} from './features.js';
import {
  computeExplorationBonus,
  computeMlCandidateScore,
  createInitialBanditModel,
  predictBanditProbability,
  updateBanditOnline,
} from './online-bandit.js';
import type {
  TemporalBacktestResult,
  TemporalEvalMetrics,
  TopicMasteryState,
} from './types.js';

function nowMsPrecise(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Baseline heuristic probability estimator derived solely from rating delta (no ML weights).
 */
function baselineSolveProb(userRating: number, problemRating: number | null): number {
  const r = problemRating ?? userRating;
  return 1 / (1 + Math.pow(10, (r - userRating) / 400));
}

function logLossSingle(y: 0 | 1, p: number): number {
  const clipped = Math.max(1e-6, Math.min(1 - 1e-6, p));
  return -(y * Math.log(clipped) + (1 - y) * Math.log(1 - clipped));
}

function brierSingle(y: 0 | 1, p: number): number {
  const d = p - y;
  return d * d;
}

/**
 * Strictly chronological (zero-future-leakage) prequential backtester comparing
 * Baseline Heuristic vs On-Device ML across the user's real history.
 *
 * Protocol:
 * 1. Sort all historical outcomes strictly by ascending timestamp.
 * 2. Train solely on the earliest 70% (`trainSlice`).
 * 3. Evaluate on the future 30% (`testSlice`) sequentially:
 *    - Before observing test event `k`, predict probability & rank candidate pool (using ONLY past state).
 *    - Measure Log-Loss, Brier Score, Hit@5, Hit@10, NDCG@10, Topic-Gap Closure, Duplicate Solved Rate, and latency.
 *    - Only AFTER scoring event `k`, run the online SGD update + mastery update so future predictions remain strictly causal.
 */
export function evaluateTemporalHoldout(input: {
  userRating: number | null;
  submissions: CfSubmissionRecord[];
  feedbackEvents: MlFeedbackEventRecord[];
  catalog: CatalogProblem[];
  goal?: Partial<TrainingGoalConfig> | null;
  ratingHistory?: import('@anodos/shared').CfRatingChangeRecord[];
  maxLogLossDelta?: number;
}): TemporalBacktestResult {
  let baseRating = input.ratingHistory ? 1000 : input.userRating && input.userRating > 0 ? input.userRating : 1000;
  const maxLogLossDelta = input.maxLogLossDelta ?? 0.015;
  const { examples } = buildCausalTrainingStream({
    userRating: baseRating,
    submissions: input.submissions,
    feedbackEvents: input.feedbackEvents,
    ratingHistory: input.ratingHistory,
    goal: input.ratingHistory ? null : input.goal,
  });

  if (examples.length < 10) {
    const zero: TemporalEvalMetrics = {
      hitAt5: 0,
      hitAt10: 0,
      ndcgAt10: 0,
      brierScore: 0.25,
      logLoss: 0.6931,
      topicGapClosureRate: 0,
      duplicateSolvedRate: 0,
      avgInferenceLatencyMs: 0,
      avgOnlineUpdateLatencyMs: 0,
    };
    return {
      trainSize: examples.length,
      testSize: 0,
      baseline: zero,
      ml: zero,
      promoted: false,
      promotionReason: 'Insufficient chronological outcomes for holdout validation (need >= 10).',
    };
  }

  const splitIdx = Math.max(6, examples.length-120, Math.floor(examples.length * 0.7));
  const trainSlice = examples.slice(0, splitIdx);
  const testSlice = examples.slice(splitIdx);

  // Train ML bandit strictly on trainSlice (2 lightweight passes over small mobile history)
  const model = createInitialBanditModel();
  for (let epoch = 0; epoch < 2; epoch++) {
    for (const ex of trainSlice) {
      updateBanditOnline(model, ex.featureVector, ex.outcomeLabel, {
        learningRate: epoch === 0 ? 0.18 : 0.09,
        sampleWeight: ex.source === 'feedback' ? 1.35 : 1.0,
      });
    }
  }

  // Reconstruct strictly point-in-time context right at the train/test split boundary
  const splitTimestampSec = testSlice[0]!.timestampSec;
  const { finalContext: evalCtx } = buildCausalTrainingStream({
    userRating: baseRating,
    submissions: input.submissions,
    feedbackEvents: input.feedbackEvents,
    ratingHistory: input.ratingHistory,
    goal: input.ratingHistory ? null : input.goal,
    cutoffSec: splitTimestampSec,
  });

  // Build candidate evaluation pool from catalog + any test problems missing from fixture catalog
  const catalogMap = new Map<string, CatalogProblem>();
  for (const p of input.catalog) catalogMap.set(p.problemKey, p);
  for (const ex of testSlice) {
    if (!catalogMap.has(ex.problemKey)) {
      const [cidStr, idxStr] = ex.problemKey.split('-');
      catalogMap.set(ex.problemKey, {
        problemKey: ex.problemKey,
        contestId: Number(cidStr) || 1900,
        problemIndex: idxStr || 'C',
        name: `Problem ${ex.problemKey}`,
        rating: ex.problemRating ?? baseRating,
        tags: ex.tags,
        solvedCount: 2500,
      });
    }
  }
  const fullPool = input.catalog;

  let baseLogLossSum = 0;
  let mlLogLossSum = 0;
  let baseBrierSum = 0;
  let mlBrierSum = 0;

  let baseHit5Sum = 0;
  let baseHit10Sum = 0;
  let baseNdcg10Sum = 0;
  let baseGapSum = 0;
  let baseDupSum = 0;
  let baseInfMsSum = 0;

  let mlHit5Sum = 0;
  let mlHit10Sum = 0;
  let mlNdcg10Sum = 0;
  let mlGapSum = 0;
  let mlDupSum = 0;
  let mlInfMsSum = 0;
  let mlUpdateMsSum = 0;
  let rankingEvalSteps = 0;

  // Build rolling solved list for baseline recommender strictly from past solved keys
  const pastSolvedRecords: SolvedProblemRecord[] = [];
  const pastSolvedKeys = new Set<string>();
  for (const sub of input.submissions) {
    if (sub.creationTimeSeconds < splitTimestampSec && sub.verdict === 'OK') {
      if (!pastSolvedKeys.has(sub.problemKey)) {
        pastSolvedKeys.add(sub.problemKey);
        pastSolvedRecords.push({
          problemKey: sub.problemKey,
          contestId: sub.contestId,
          problemIndex: sub.problemIndex,
          problemName: sub.problemName,
          problemRating: sub.problemRating,
          tags: sub.tags,
          firstAcceptedAt: sub.creationTimeSeconds,
          firstSubmissionId: sub.cfSubmissionId,
          attemptsBeforeAc: 0,
          totalAttempts: 1,
          isUpsolve: true,
        });
      }
    }
  }
  const pastSubmissions = input.submissions.filter((s) => s.creationTimeSeconds < splitTimestampSec);

  for (const ex of testSlice) {
    evalCtx.nowSec = ex.timestampSec;
    if(input.ratingHistory){
      baseRating=input.ratingHistory.filter(r=>r.ratingUpdateTimeSeconds<ex.timestampSec).at(-1)?.newRating ?? 1000;
      evalCtx.userRating=baseRating;
      evalCtx.minBand=Math.max(800,baseRating-100);
      evalCtx.maxBand=Math.min(3500,baseRating+250);
    }

    // 1. Calibration & Discrimination Metrics (strictly BEFORE observing outcome)
    const pBase = baselineSolveProb(baseRating, ex.problemRating);
    const pMl = predictBanditProbability(model, ex.featureVector);
    baseLogLossSum += logLossSingle(ex.outcomeLabel, pBase);
    mlLogLossSum += logLossSingle(ex.outcomeLabel, pMl);
    baseBrierSum += brierSingle(ex.outcomeLabel, pBase);
    mlBrierSum += brierSingle(ex.outcomeLabel, pMl);

    // 2. Ranking Metrics on positive future events (Hit@5, Hit@10, NDCG@10, Topic-Gap Closure, Duplicate Rate)
    if (ex.outcomeLabel === 1 && !evalCtx.solvedKeys.has(ex.problemKey)) {
      rankingEvalSteps += 1;

      // Standard RecSys sampled ranking pool: 1 true future positive + 29 unsolved distractors near user band
      const targetProblem = catalogMap.get(ex.problemKey)!;
      const distractors: CatalogProblem[] = [];
      const poolLen = fullPool.length;
      const stride = 1;
      let cursor = (rankingEvalSteps * 13) % Math.max(1, poolLen);
      for (let probed = 0; probed < poolLen && distractors.length < 29; probed++) {
        const p = fullPool[cursor]!;
        cursor = (cursor + stride) % poolLen;
        if (p.problemKey === ex.problemKey) continue;
        if (evalCtx.solvedKeys.has(p.problemKey)) continue;
        if (p.rating !== null && Math.abs(p.rating - baseRating) <= 400) {
          distractors.push(p);
        }
      }
      const evalCandidates = [targetProblem, ...distractors];

      // Determine current weak/decayed tags strictly before event
      const weakTagSet = identifyWeakOrDecayedTags(evalCtx.masteries, baseRating, evalCtx.nowSec);

      // Baseline ranking across full evalCandidates (no artificial score cliff!)
      const tBaseStart = nowMsPrecise();
      const baseRankedAll = computeRecommendations({
        userRating: baseRating,
        solvedProblems: pastSolvedRecords,
        submissions: pastSubmissions,
        catalog: evalCandidates,
        goal: input.ratingHistory ? null : input.goal,
        limit: evalCandidates.length,
      });
      const baseTop10 = baseRankedAll.slice(0, 10);
      baseInfMsSum += nowMsPrecise() - tBaseStart;

      const baseRankIdx = baseTop10.findIndex((r) => r.problemKey === ex.problemKey);
      if (baseRankIdx >= 0 && baseRankIdx < 5) baseHit5Sum += 1;
      if (baseRankIdx >= 0 && baseRankIdx < 10) {
        baseHit10Sum += 1;
        baseNdcg10Sum += 1 / Math.log2(baseRankIdx + 2);
      }
      baseGapSum += computeGapClosure(baseTop10, weakTagSet);
      baseDupSum += baseTop10.filter((r) => evalCtx.solvedKeys.has(r.problemKey)).length / Math.max(1, baseTop10.length);

      // ML ranking (strictly excluding solvedKeys; uses every candidate's true baseline score)
      const tMlStart = nowMsPrecise();
      const baseScoreByKey = new Map(baseRankedAll.map((r) => [r.problemKey, r.score]));
      const mlRanked = evalCandidates
        .filter((p) => !evalCtx.solvedKeys.has(p.problemKey))
        .map((p) => {
          const fv = extractCandidateFeatures(catalogProblemToCandidate(p), evalCtx);
          const pred = predictBanditProbability(model, fv);
          const ucb = computeExplorationBonus(model, fv, 0.06);
          const mlScore = computeMlCandidateScore({
            stage: 'ML-2',
            features: fv,
            predictedProb: pred,
            explorationBonus: ucb,
          });
          const bScore = baseScoreByKey.get(p.problemKey) ?? 20;
          const blended = 0.7 * mlScore + 0.3 * bScore;
          return { problemKey: p.problemKey, tags: p.tags, blended };
        })
        .sort((a, b) => b.blended - a.blended)
        .slice(0, 10);
      mlInfMsSum += nowMsPrecise() - tMlStart;

      const mlRankIdx = mlRanked.findIndex((r) => r.problemKey === ex.problemKey);
      if (mlRankIdx >= 0 && mlRankIdx < 5) mlHit5Sum += 1;
      if (mlRankIdx >= 0 && mlRankIdx < 10) {
        mlHit10Sum += 1;
        mlNdcg10Sum += 1 / Math.log2(mlRankIdx + 2);
      }
      mlGapSum += computeGapClosure(mlRanked, weakTagSet);
      mlDupSum += mlRanked.filter((r) => evalCtx.solvedKeys.has(r.problemKey)).length / Math.max(1, mlRanked.length);
    }

    // 3. Online post-observation update (strictly AFTER scoring!)
    const tUpdStart = nowMsPrecise();
    updateBanditOnline(model, ex.featureVector, ex.outcomeLabel, {
      learningRate: 0.12,
      sampleWeight: ex.source === 'feedback' ? 1.35 : 1.0,
    });
    mlUpdateMsSum += nowMsPrecise() - tUpdStart;

    if (ex.outcomeLabel === 1 && ex.source === 'submission') {
      evalCtx.solvedKeys.add(ex.problemKey);
      pastSolvedRecords.push({
        problemKey: ex.problemKey,
        contestId: Number(ex.problemKey.split('-')[0]) || 1900,
        problemIndex: ex.problemKey.split('-')[1] || 'C',
        problemName: ex.problemKey,
        problemRating: ex.problemRating,
        tags: ex.tags,
        firstAcceptedAt: ex.timestampSec,
        firstSubmissionId: ex.timestampSec,
        attemptsBeforeAc: 0,
        totalAttempts: 1,
        isUpsolve: true,
      });
    }
    applyMasteryOutcome(evalCtx.masteries, {
      tags: ex.tags,
      problemRating: ex.problemRating,
      outcomeScore: ex.outcomeLabel === 1 ? 1.0 : 0.15,
      solved: ex.outcomeLabel === 1,
      timestampSec: ex.timestampSec,
      priorRating: baseRating,
    });
  }

  const n = Math.max(1, testSlice.length);
  const rk = Math.max(1, rankingEvalSteps);

  const baseline: TemporalEvalMetrics = {
    hitAt5: Number((baseHit5Sum / rk).toFixed(4)),
    hitAt10: Number((baseHit10Sum / rk).toFixed(4)),
    ndcgAt10: Number((baseNdcg10Sum / rk).toFixed(4)),
    brierScore: Number((baseBrierSum / n).toFixed(4)),
    logLoss: Number((baseLogLossSum / n).toFixed(4)),
    topicGapClosureRate: Number((baseGapSum / rk).toFixed(4)),
    duplicateSolvedRate: Number((baseDupSum / rk).toFixed(4)),
    avgInferenceLatencyMs: Number((baseInfMsSum / rk).toFixed(3)),
    avgOnlineUpdateLatencyMs: 0,
  };

  const ml: TemporalEvalMetrics = {
    hitAt5: Number((mlHit5Sum / rk).toFixed(4)),
    hitAt10: Number((mlHit10Sum / rk).toFixed(4)),
    ndcgAt10: Number((mlNdcg10Sum / rk).toFixed(4)),
    brierScore: Number((mlBrierSum / n).toFixed(4)),
    logLoss: Number((mlLogLossSum / n).toFixed(4)),
    topicGapClosureRate: Number((mlGapSum / rk).toFixed(4)),
    duplicateSolvedRate: Number((mlDupSum / rk).toFixed(4)),
    avgInferenceLatencyMs: Number((mlInfMsSum / rk).toFixed(3)),
    avgOnlineUpdateLatencyMs: Number((mlUpdateMsSum / n).toFixed(4)),
  };

  const logLossOk = ml.logLoss <= baseline.logLoss + maxLogLossDelta;
  const ndcgImprovedOrEqual = ml.ndcgAt10 >= baseline.ndcgAt10 - 0.01;
  const noDuplicateLeak = ml.duplicateSolvedRate === 0;
  const promoted = testSlice.length >= 4 && rankingEvalSteps > 0 && noDuplicateLeak && logLossOk && ndcgImprovedOrEqual;

  const promotionReason = promoted
    ? `Passed temporal holdout (Log-Loss ${ml.logLoss.toFixed(3)} vs baseline ${baseline.logLoss.toFixed(3)}, NDCG@10 ${ml.ndcgAt10.toFixed(3)} vs ${baseline.ndcgAt10.toFixed(3)}).`
    : `Kept conservative fallback (Log-Loss ${ml.logLoss.toFixed(3)} vs baseline ${baseline.logLoss.toFixed(3)}, NDCG@10 ${ml.ndcgAt10.toFixed(3)} vs ${baseline.ndcgAt10.toFixed(3)}).`;

  return {
    trainSize: trainSlice.length,
    testSize: testSlice.length,
    baseline,
    ml,
    promoted,
    promotionReason,
  };
}

function identifyWeakOrDecayedTags(
  masteries: Map<string, TopicMasteryState>,
  userRating: number,
  nowSec: number,
): Set<string> {
  const weak = new Set<string>();
  const core = ['dp', 'graphs', 'greedy', 'binary search', 'math', 'data structures', 'trees', 'strings'];
  for (const tag of core) {
    const st = masteries.get(tag);
    if (!st || st.masteryRating < userRating - 40 || (nowSec - st.lastEventSec) > 14 * 86_400) {
      weak.add(tag);
    }
  }
  return weak;
}

function computeGapClosure(items: Array<{ tags: string[] }>, weakTagSet: Set<string>): number {
  if (items.length === 0) return 0;
  let hits = 0;
  for (const it of items) {
    if (it.tags.some((t) => weakTagSet.has(normalizeTag(t)))) hits += 1;
  }
  return hits / items.length;
}
