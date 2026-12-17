import { adaptiveCoach, coachVersion } from './adaptive.js';
import { practicePolicy } from './policy.js';
import {
  buildCodeforcesProblemUrl,
  type CatalogProblem,
} from '@anodos/shared';
import type {
  AnodosLocalRepository,
  MlFeedbackEventType,
  MlModelStateRecord,
} from '@anodos/local-core';
import { computeRecommendations } from '@anodos/training';
import {
  computeTopicEntropy,
  normalizeTag,
  toTopicMasteryRecords,
} from './elo-mastery.js';
import {
  buildCausalTrainingStream,
  catalogProblemToCandidate,
  extractCandidateFeatures,
} from './features.js';
import {
  computeExplorationBonus,
  computeFeatureAttributions,
  computeMlCandidateScore,
  createInitialBanditModel,
  predictBanditProbability,
  updateBanditOnline,
} from './online-bandit.js';
import { evaluateTemporalHoldout } from './evaluator.js';
import {
  DEFAULT_ML_MATURITY_THRESHOLDS,
  type BanditModelParams,
  type MlDataMaturityReport,
  type MlMaturityThresholds,
  type MlRecommendedProblem,
  type MlStage,
  type OnDeviceMlEngineInput,
  type OnDeviceMlEngineOutput,
  type TemporalBacktestResult,
} from './types.js';

function nowMsPrecise(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function resolveThresholds(
  override?: Partial<MlMaturityThresholds>,
): MlMaturityThresholds {
  return {
    ...DEFAULT_ML_MATURITY_THRESHOLDS,
    ...override,
  };
}

/**
 * Multi-criteria data sufficiency & quality assessment (not just solve count).
 */
export function assessDataMaturity(input: {
  uniqueSolves: number;
  ratedSolves: number;
  tagCounts: Map<string, number>;
  labeledOutcomes: number;
  positiveOutcomes: number;
  negativeOutcomes: number;
  thresholds?: Partial<MlMaturityThresholds>;
}): MlDataMaturityReport {
  const th = resolveThresholds(input.thresholds);
  const distinctTags = [...input.tagCounts.values()].filter((c) => c > 0).length;
  const tagEntropy = computeTopicEntropy(input.tagCounts);

  const ml1BlocksEn: string[] = [];
  const ml1BlocksAr: string[] = [];

  if (input.uniqueSolves < th.ml1MinUniqueSolves) {
    ml1BlocksEn.push(`Need ${th.ml1MinUniqueSolves} solved problems (${input.uniqueSolves} so far) for ML-1.`);
    ml1BlocksAr.push(`يلزم ${th.ml1MinUniqueSolves} مسألة محلولة (الحالي ${input.uniqueSolves}) لتفعيل ML-1.`);
  }
  if (input.ratedSolves < th.ml1MinRatedSolves) {
    ml1BlocksEn.push(`Need ${th.ml1MinRatedSolves} rated solves (${input.ratedSolves} so far) for ML-1.`);
    ml1BlocksAr.push(`يلزم ${th.ml1MinRatedSolves} مسألة مصنّفة (الحالي ${input.ratedSolves}) لتفعيل ML-1.`);
  }
  if (distinctTags < th.ml1MinDistinctTags) {
    ml1BlocksEn.push(`Need ${th.ml1MinDistinctTags} distinct topics (${distinctTags} so far) for ML-1.`);
    ml1BlocksAr.push(`يلزم ${th.ml1MinDistinctTags} مواضيع مختلفة (الحالي ${distinctTags}) لتفعيل ML-1.`);
  }
  if (tagEntropy < th.ml1MinTagEntropy) {
    ml1BlocksEn.push(`Topic diversity entropy ${tagEntropy.toFixed(2)} < ${th.ml1MinTagEntropy} bits for ML-1.`);
    ml1BlocksAr.push(`تنوع المواضيع ${tagEntropy.toFixed(2)} أقل من الحد ${th.ml1MinTagEntropy} لتفعيل ML-1.`);
  }

  if (ml1BlocksEn.length > 0) {
    return {
      eligibleStage: 'ML-0',
      uniqueSolves: input.uniqueSolves,
      ratedSolves: input.ratedSolves,
      distinctTags,
      tagEntropy,
      labeledOutcomes: input.labeledOutcomes,
      positiveOutcomes: input.positiveOutcomes,
      negativeOutcomes: input.negativeOutcomes,
      blockingReasonsEn: ml1BlocksEn,
      blockingReasonsAr: ml1BlocksAr,
    };
  }

  const ml2BlocksEn: string[] = [];
  const ml2BlocksAr: string[] = [];

  if (input.uniqueSolves < th.ml2MinUniqueSolves) {
    ml2BlocksEn.push(`Need ${th.ml2MinUniqueSolves} unique solves (${input.uniqueSolves}) for ML-2.`);
    ml2BlocksAr.push(`يلزم ${th.ml2MinUniqueSolves} مسألة محلولة (${input.uniqueSolves}) لتفعيل ML-2.`);
  }
  if (input.ratedSolves < th.ml2MinRatedSolves) {
    ml2BlocksEn.push(`Need ${th.ml2MinRatedSolves} rated solves (${input.ratedSolves}) for ML-2.`);
    ml2BlocksAr.push(`يلزم ${th.ml2MinRatedSolves} مسألة مصنّفة (${input.ratedSolves}) لتفعيل ML-2.`);
  }
  if (distinctTags < th.ml2MinDistinctTags) {
    ml2BlocksEn.push(`Need ${th.ml2MinDistinctTags} distinct topics (${distinctTags}) for ML-2.`);
    ml2BlocksAr.push(`يلزم ${th.ml2MinDistinctTags} مواضيع مختلفة (${distinctTags}) لتفعيل ML-2.`);
  }
  if (tagEntropy < th.ml2MinTagEntropy) {
    ml2BlocksEn.push(`Topic entropy ${tagEntropy.toFixed(2)} < ${th.ml2MinTagEntropy} bits for ML-2.`);
    ml2BlocksAr.push(`تنوع المواضيع ${tagEntropy.toFixed(2)} أقل من ${th.ml2MinTagEntropy} لتفعيل ML-2.`);
  }
  if (input.labeledOutcomes < th.ml2MinLabeledOutcomes) {
    ml2BlocksEn.push(`Need ${th.ml2MinLabeledOutcomes} learning outcomes (${input.labeledOutcomes}) for ML-2.`);
    ml2BlocksAr.push(`يلزم ${th.ml2MinLabeledOutcomes} نتيجة تعلم (${input.labeledOutcomes}) لتفعيل ML-2.`);
  }
  if (input.positiveOutcomes < th.ml2MinPositiveOutcomes) {
    ml2BlocksEn.push(`Need ${th.ml2MinPositiveOutcomes} positive outcomes (${input.positiveOutcomes}) for ML-2.`);
    ml2BlocksAr.push(`يلزم ${th.ml2MinPositiveOutcomes} نتيجة إيجابية (${input.positiveOutcomes}) لتفعيل ML-2.`);
  }
  if (input.negativeOutcomes < th.ml2MinNegativeOutcomes) {
    ml2BlocksEn.push(`Need ${th.ml2MinNegativeOutcomes} challenge/negative outcomes (${input.negativeOutcomes}) for ML-2.`);
    ml2BlocksAr.push(`يلزم ${th.ml2MinNegativeOutcomes} إشارة صعوبة/تحدٍّ (${input.negativeOutcomes}) لتفعيل ML-2.`);
  }

  return {
    eligibleStage: ml2BlocksEn.length === 0 ? 'ML-2' : 'ML-1',
    uniqueSolves: input.uniqueSolves,
    ratedSolves: input.ratedSolves,
    distinctTags,
    tagEntropy,
    labeledOutcomes: input.labeledOutcomes,
    positiveOutcomes: input.positiveOutcomes,
    negativeOutcomes: input.negativeOutcomes,
    blockingReasonsEn: ml2BlocksEn,
    blockingReasonsAr: ml2BlocksAr,
  };
}

/**
 * Core pure-TypeScript on-device ML recommendation & training pipeline.
 * Runs completely locally with zero network or cloud dependencies.
 */
export function trainAndRecommendOnDevice(input: OnDeviceMlEngineInput, ranking: '3.2' | '3.3' = '3.3'): OnDeviceMlEngineOutput {
  const handleLower = input.handle.trim().toLowerCase();
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const limit = input.limit ?? 15;
  const thresholds = resolveThresholds(input.thresholds);

  const tTrainStart = nowMsPrecise();

  // 1. Causal chronological timeline & point-in-time mastery state (strictly < nowSec + 1)
  const { examples, finalContext } = buildCausalTrainingStream({
    userRating: input.userRating,
    submissions: input.submissions,
    feedbackEvents: input.feedbackEvents,
    goal: input.goal,
    ratingHistory: input.ratingHistory,
    cutoffSec: nowSec + 1,
  });
  finalContext.nowSec = nowSec;
  finalContext.userRating=input.userRating ?? 1000;
  finalContext.goalWeakTopics=new Set(input.goal?.weakTopics?.map(normalizeTag) ?? []);
  finalContext.minBand=input.goal?.preferredMinRating ?? Math.max(800,finalContext.userRating-100);
  finalContext.maxBand=input.goal?.preferredMaxRating ?? Math.min(3500,finalContext.userRating+250);
  finalContext.previouslyRecommendedKeys = input.previouslyRecommendedKeys;

  // Ensure every solvedProblem in canonical solved set is excluded (belt-and-suspenders)
  for (const sp of input.solvedProblems) {
    finalContext.solvedKeys.add(sp.problemKey);
  }

  // Compute data maturity & diversity quality
  const tagCounts = new Map<string, number>();
  let ratedSolves = 0;
  for (const sp of input.solvedProblems) {
    if (sp.problemRating !== null) ratedSolves += 1;
    for (const raw of sp.tags) {
      const tag = normalizeTag(raw);
      if (tag) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const positiveOutcomes = examples.filter((e) => e.outcomeLabel === 1).length;
  const negativeOutcomes = examples.filter((e) => e.outcomeLabel === 0).length;

  const maturity = assessDataMaturity({
    uniqueSolves: input.solvedProblems.length,
    ratedSolves,
    tagCounts,
    labeledOutcomes: examples.length,
    positiveOutcomes,
    negativeOutcomes,
    thresholds,
  });

  // 2. Determine active stage & train online bandit if eligible
  let activeStage: MlStage = input.mlEnabled === false ? 'ML-0' : maturity.eligibleStage;
  let alpha = 0;
  let backtest: TemporalBacktestResult | null = null;
  const bandit: BanditModelParams = createInitialBanditModel();

  if (activeStage === 'ML-2') {
    if (thresholds.ml2RequireValidationPass) {
      backtest = evaluateTemporalHoldout({
        userRating: input.userRating,
        submissions: input.submissions,
        feedbackEvents: input.feedbackEvents,
        catalog: input.catalog,
        goal: input.goal,
        ratingHistory: input.ratingHistory,
        maxLogLossDelta: thresholds.ml2ValidationMaxLogLossDelta,
      });
    }

    if (!backtest || backtest.promoted) {
      // Train full chronological stream with 2 lightweight passes
      for (let epoch = 0; epoch < 2; epoch++) {
        for (const ex of examples) {
          updateBanditOnline(bandit, ex.featureVector, ex.outcomeLabel, {
            learningRate: epoch === 0 ? 0.18 : 0.09,
            sampleWeight: ex.source === 'feedback' ? 1.35 : 1.0,
          });
        }
      }
      alpha = Number(Math.min(0.7, 0.35 + 0.35 * Math.min(1, examples.length / 80)).toFixed(3));
    } else {
      // Temporal holdout did not pass promotion gate — safely fall back to ML-1!
      activeStage = 'ML-1';
      alpha = 0.4;
    }
  } else if (activeStage === 'ML-1') {
    alpha = 0.4;
  }

  const trainingLatencyMs = Number((nowMsPrecise() - tTrainStart).toFixed(3));

  // 3. Generate deterministic baseline pool (widened to 60 for ML re-ranking)
  const tInfStart = nowMsPrecise();
  const suppressed=new Set(input.picks?.filter(r=>r.outcome==='skipped' &&
    (r.answered ?? r.shown)<=nowSec && nowSec-(r.answered ?? r.shown)<30*86400).map(r=>r.problem));
  const baselinePool = computeRecommendations({
    userRating: input.userRating,
    solvedProblems: input.solvedProblems,
    submissions: input.submissions,
    catalog: input.catalog.filter(p=>!suppressed.has(p.problemKey)),
    goal: input.goal,
    previouslyRecommendedKeys: input.previouslyRecommendedKeys,
    limit: Math.max(ranking==='3.3' ? 120 : 45, limit * 3),
  });

  // Map baseline by problemKey and merge catalog metadata
  const catalogByKey = new Map<string, CatalogProblem>();
  for (const p of input.catalog) catalogByKey.set(p.problemKey, p);

  const policy = practicePolicy(input, finalContext);
  let adapt: ReturnType<typeof adaptiveCoach>=null;
  if(!input.legacyOnly && ranking==='3.3'){
    try { adapt=adaptiveCoach(input,nowSec); } catch { /* retain local policy */ }
  }
  const scored: MlRecommendedProblem[] = [];
  for (const base of baselinePool) {
    // Hard invariant: never recommend solved problems
    if (finalContext.solvedKeys.has(base.problemKey)) continue;

    const catalogEntry = catalogByKey.get(base.problemKey);
    const fv = extractCandidateFeatures(
      catalogEntry
        ? catalogProblemToCandidate(catalogEntry)
        : {
            problemKey: base.problemKey,
            contestId: base.contestId,
            rating: base.rating,
            tags: base.tags,
            solvedCount: base.solvedCount,
          },
      finalContext,
    );

    const predictedSolveProb =
      activeStage === 'ML-2'
        ? predictBanditProbability(bandit, fv)
        : 1 / (1 + Math.pow(10, ((base.rating ?? finalContext.userRating) - finalContext.userRating) / 400));

    const explorationBonus =
      activeStage === 'ML-2' ? computeExplorationBonus(bandit, fv, 0.08) : 0;

    const mlScore =
      activeStage === 'ML-0'
        ? base.score
        : computeMlCandidateScore({
            stage: activeStage,
            features: fv,
            predictedProb: predictedSolveProb,
            explorationBonus,
          });

    // Normalize baseline score cleanly onto [0, 100] before blending
    const normalizedBase = Math.max(1, Math.min(100, base.score));
    const {evidence, bonus, reasonEn, reasonAr} = policy(base);
    let blendedScore = Math.round((1 - alpha) * normalizedBase + alpha * mlScore + (ranking === '3.3' ? bonus : 0));

    let probability=predictedSolveProb;
    if(adapt && base.rating!=null){
      let personal: ReturnType<typeof adapt> = null;
      // Inference can fail after initialization. Keep this candidate's local score.
      try { personal=adapt(base.rating,evidence); } catch { adapt=null; }
      if(personal && Number.isFinite(personal.probability) && Number.isFinite(personal.adjustment) && !evidence.priorFails){
        probability=personal.probability;
        if(personal.strength>0){
          const {n,wins,attempts,recent_n,recent_wins,adjustment}=personal;
          evidence.adaptation={n,wins,attempts,recent_n,recent_wins,adjustment};
          blendedScore+=adjustment;
        }
      }
    }
    // Calibrated confidence in [0.25, 0.96] reflecting stage maturity, sample density, and low uncertainty
    const sampleFactor = Math.min(1, examples.length / 60);
    const confidence =
      activeStage === 'ML-0'
        ? 0.45
        : activeStage === 'ML-1'
          ? Number((0.55 + 0.25 * Math.min(1, input.solvedProblems.length / 35)).toFixed(2))
          : Number(
              Math.max(
                0.5,
                Math.min(0.96, 0.65 + 0.28 * sampleFactor - 0.5 * explorationBonus),
              ).toFixed(2),
            );

    const topAttributions = computeFeatureAttributions(bandit, fv, activeStage);


    scored.push({
      ...base,
      evidence,
      reasonTextAr: reasonAr,
      score: blendedScore,
      reasonText: reasonEn,
      url: base.url || buildCodeforcesProblemUrl({ contestId: base.contestId, index: base.problemIndex }),
      mlStage: activeStage,
      baselineScore: normalizedBase,
      mlScore,
      blendedScore,
      predictedSolveProb: Number(probability.toFixed(6)),
      confidence,
      explorationBonus: Number(explorationBonus.toFixed(4)),
      featureVector: fv,
      topAttributions,
      reasonEn,
      reasonAr,
    });
  }

  // Sort by blended score descending and apply soft topic diversity cap (<= 3 per focus topic)
  scored.sort((a, b) => b.blendedScore - a.blendedScore || b.solvedCount - a.solvedCount);

  const selected: MlRecommendedProblem[] = [];
  const topicPicked = new Map<string, number>();
  for (const item of scored) {
    if (selected.length >= limit) break;
    const count = topicPicked.get(item.topicFocus) ?? 0;
    if (ranking === '3.2' ? count >= 3 && scored.length > limit*2 : count >= (selected.length < 3 ? 1 : 3)) continue;
    selected.push(item);
    topicPicked.set(item.topicFocus, count + 1);
  }
  if (selected.length < limit) {
    const picked = new Set(selected.map((s) => s.problemKey));
    for (const item of scored) {
      if (selected.length >= limit) break;
      if (!picked.has(item.problemKey)) {
        selected.push(item);
        picked.add(item.problemKey);
      }
    }
  }

  const inferenceLatencyMs = Number((nowMsPrecise() - tInfStart).toFixed(3));

  const topicMasteries = toTopicMasteryRecords(handleLower, finalContext.masteries, nowIso);
  const modelState: MlModelStateRecord = {
    handleLower,
    stage: activeStage,
    weights: bandit.weights.map((w) => Number(w.toFixed(5))),
    bias: Number(bandit.bias.toFixed(5)),
    alpha,
    samplesTrained: bandit.samplesTrained,
    positiveSamples: bandit.positiveSamples,
    negativeSamples: bandit.negativeSamples,
    baselineLogLoss: backtest ? backtest.baseline.logLoss : null,
    mlLogLoss: backtest ? backtest.ml.logLoss : null,
    baselineNdcg: backtest ? backtest.baseline.ndcgAt10 : null,
    mlNdcg: backtest ? backtest.ml.ndcgAt10 : null,
    updatedAt: nowIso,
  };

  const statusLabelEn =
    activeStage === 'ML-2'
      ? `On-Device ML-2 Active · ${examples.length} local outcomes · α=${Math.round(alpha * 100)}%`
      : activeStage === 'ML-1'
        ? `On-Device ML-1 Elo Mastery · ${topicMasteries.length} topics tracked`
        : `Baseline Heuristic (ML-0) · Collecting local history`;

  const statusLabelAr =
    activeStage === 'ML-2'
      ? `التعلم المحلي ML-2 نشط · ${examples.length} تفاعل محلي · وزن ${Math.round(alpha * 100)}%`
      : activeStage === 'ML-1'
        ? `إتقان المواضيع المحلي ML-1 · ${topicMasteries.length} موضوع`
        : `التوصيات الأساسية (ML-0) · جارٍ بناء السجل المحلي`;

  return {
    stage: activeStage,
    alpha,
    maturity,
    topicMasteries,
    modelState,
    backtest,
    recommendations: selected,
    inferenceLatencyMs,
    trainingLatencyMs,
    statusLabelEn,
    statusLabelAr,
  };
}

/**
 * End-to-end local SQLite convenience wrapper: reads strictly from `AnodosLocalRepository`,
 * runs on-device ML training/inference, and persists updated masteries, model state, and eval history locally.
 */
export async function recommendWithLocalRepo(
  repo: AnodosLocalRepository,
  handle: string,
  opts: {
    limit?: number;
    thresholds?: Partial<MlMaturityThresholds>;
    persistState?: boolean;
    forceRecompute?: boolean;
  } = {},
): Promise<OnDeviceMlEngineOutput> {
  const limit = opts.limit ?? 15;
  const handleLower = handle.trim().toLowerCase();
  const [prefs, catalogState, fbRow, existingModel] = await Promise.all([
    repo.getPreferences(),
    repo.getCatalogSyncState(),
    repo.sql.get<{ c: number; m: number | null }>(
      'SELECT COUNT(*) as c, MAX(created_at_sec) as m FROM ml_feedback_events WHERE handle_lower = ?',
      [handleLower],
    ),
    repo.getMlModelState(handleLower),
  ]);

  const now = Math.floor(Date.now()/1000);
  const picks: Awaited<ReturnType<typeof repo.picks>> = prefs.mlEnabled ? await repo.picks(handleLower) : [];
  const previous = new Set(picks.filter(p=>now-p.shown>=86400 && p.outcome==='recommended').map(p=>p.problem));
  const thresholdsKey = opts.thresholds ? JSON.stringify(opts.thresholds) : 'default';
  const extraKey = `ml:${prefs.mlEnabled ? 1 : 0}|lim:${limit}|cat:${catalogState.problemCount}|fb:${fbRow?.c ?? 0}:${fbRow?.m ?? 0}|th:${thresholdsKey}|policy:${coachVersion}:rc1:${Math.floor(now/86400)}:${picks.filter(p=>p.answered).map(p=>p.id+p.feedback+p.outcome).join(",")}`;

  const runCompute = async (): Promise<OnDeviceMlEngineOutput> => {
    const [profile, solved, submissions, goal, feedbackEvents, ratingHistory] = await Promise.all([
      repo.getCfProfile(handleLower),
      repo.getSolvedProblems(handleLower),
      prefs.mlEnabled ? repo.getSubmissions(handleLower,2000) : [],
      repo.getGoal(handleLower),
      prefs.mlEnabled ? repo.listMlFeedbackEvents(handleLower, 500) : [],
      prefs.mlEnabled ? repo.getRatingHistory(handleLower) : [],
    ]);

    const center = profile?.rating || 900;
    const catalogRes = await repo.queryCatalog({limit:500,unsolvedFor:handleLower,
      minRating:goal?.preferredMinRating ?? Math.max(800,Math.min(3200,center-200)),
      maxRating:goal?.preferredMaxRating ?? Math.min(3500,center+350)});
    // Yield to navigation before running the bounded chronological pass.
    await new Promise<void>(resolve=>setTimeout(resolve,0));
    const result = trainAndRecommendOnDevice({
      legacyOnly: !prefs.mlEnabled,
      handle,
      userRating: profile?.rating ?? null,
      solvedProblems: solved,
      submissions: prefs.mlEnabled ? submissions : [],
      catalog: catalogRes.items,
      ratingHistory, picks, previouslyRecommendedKeys: previous,
      feedbackEvents: prefs.mlEnabled ? feedbackEvents : [],
      goal,
      existingModelState: existingModel,
      mlEnabled: prefs.mlEnabled,
      thresholds: opts.thresholds,
      limit,
    });

    if (opts.persistState !== false && prefs.mlEnabled &&
        result.modelState.weights.every(Number.isFinite) && Number.isFinite(result.modelState.bias) &&
        !(existingModel?.stage === 'ML-2' && result.stage !== 'ML-2') &&
        (await repo.getPreferences()).mlEnabled) {
      await repo.saveMlTopicMasteries(handleLower, result.topicMasteries);
      await repo.saveMlModelState(result.modelState);
      if (result.backtest) {
        await repo.recordMlEvalRun({
          handleLower: result.modelState.handleLower,
          evaluatedAt: result.modelState.updatedAt,
          trainSize: result.backtest.trainSize,
          testSize: result.backtest.testSize,
          baselineMetrics: { ...result.backtest.baseline },
          mlMetrics: { ...result.backtest.ml },
          promoted: result.backtest.promoted,
        });
      }
    }

    return result;
  };

  if (opts.forceRecompute || opts.persistState === false) {
    return runCompute();
  }

  const cached = await repo.getOrComputeCachedAnalytics<OnDeviceMlEngineOutput>(
    handleLower,
    `ml_recs:${limit}`,
    extraKey,
    runCompute,
  );
  return cached!;
}

/**
 * Compatibility entry point for bookmarks and older clients.
 * Invalidate the ranking without converting preference events to solve outcomes.
 */
export async function recordFeedbackAndUpdateLocalMl(
  repo: AnodosLocalRepository,
  input: {
    handle: string;
    problemKey: string;
    problemRating: number | null;
    tags: string[];
    eventType: MlFeedbackEventType;
    featureVector?: number[];
  },
): Promise<{ updateLatencyMs: number; updatedModel: MlModelStateRecord | null }> {
  const t0 = nowMsPrecise();
  if ((await repo.getPreferences()).mlEnabled) await repo.recordMlFeedbackEvent(input);

  // Passive actions and perceived difficulty never generate synthetic solves.
  const updatedModel = await repo.getMlModelState(input.handle);
  await repo.invalidateAnalyticsCache(input.handle, ['ml_recs:']);
  const updateLatencyMs = Number((nowMsPrecise() - t0).toFixed(3));
  return { updateLatencyMs, updatedModel };
}
