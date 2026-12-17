import { localizeTopicTag } from '@anodos/training';
import {
  ML_FEATURE_COUNT,
  ML_FEATURE_NAMES,
  type BanditModelParams,
  type FeatureAttribution,
  type MlFeatureName,
  type MlStage,
} from './types.js';

/**
 * Mild domain-informed prior weights (weakly regularized) so cold-to-warm transitions
 * stay directionally sane while online SGD adapts quickly to each user's actual behavior.
 */
const PRIOR_WEIGHTS: readonly number[] = [
  -0.25, // 0: ratingDeltaNorm (harder than rating reduces raw solve prob)
  -0.45, // 1: topicMasteryDeltaNorm (harder than topic mastery reduces solve prob)
  0.12, // 2: weakTopicPriority
  0.08, // 3: spacedRepetitionDecay
  -0.22, // 4: recentVerdictFrustration
  0.15, // 5: attemptedUnsolvedBonus
  0.18, // 6: recentMomentum
  0.12, // 7: goalTopicAlignment
  0.22, // 8: goalBandAlignment
  0.35, // 9: difficultySweetSpot
  0.28, // 10: feedbackAffinity
  0.08, // 11: noveltyScore
];

const FEATURE_LABELS: Record<MlFeatureName, { en: string; ar: string }> = {
  ratingDeltaNorm: { en: 'Difficulty vs rating', ar: 'مستوى الصعوبة مقارنة بتقييمك' },
  topicMasteryDeltaNorm: { en: 'your practice in this topic', ar: 'مستوى تدريبك في هذا الموضوع' },
  weakTopicPriority: { en: 'a topic that needs practice', ar: 'موضوع يحتاج إلى تدريب' },
  spacedRepetitionDecay: { en: 'a topic due for review', ar: 'موضوع حان وقت مراجعته' },
  recentVerdictFrustration: { en: 'difficulty in recent attempts', ar: 'صعوبة في المحاولات الأخيرة' },
  attemptedUnsolvedBonus: { en: 'Unfinished attempt recovery', ar: 'إكمال مسألة بدأتها سابقاً' },
  recentMomentum: { en: 'Recent solving momentum', ar: 'زخم الحل الأخير' },
  goalTopicAlignment: { en: 'Matches your target focus', ar: 'توافق مع مواضيع هدفك' },
  goalBandAlignment: { en: 'Fits your rating band', ar: 'ضمن نطاق الصعوبة المستهدف' },
  difficultySweetSpot: { en: 'Optimal challenge zone', ar: 'منطقة التحدي المثالية' },
  feedbackAffinity: { en: 'Your personal feedback preference', ar: 'مواءمة تفضيلاتك وتقييماتك المحلية' },
  noveltyScore: { en: 'Fresh modern problem', ar: 'مسألة حديثة غير مكررة' },
};

export function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-Math.min(30, z));
    return 1 / (1 + ez);
  }
  const ez = Math.exp(Math.max(-30, z));
  return ez / (1 + ez);
}

export function createInitialBanditModel(): BanditModelParams {
  return {
    weights: [...PRIOR_WEIGHTS],
    bias: 0.15,
    gradSqSum: new Array<number>(ML_FEATURE_COUNT).fill(1.0),
    samplesTrained: 0,
    positiveSamples: 0,
    negativeSamples: 0,
  };
}

export function cloneBanditModel(model: BanditModelParams): BanditModelParams {
  return {
    weights: [...model.weights],
    bias: model.bias,
    gradSqSum: [...model.gradSqSum],
    samplesTrained: model.samplesTrained,
    positiveSamples: model.positiveSamples,
    negativeSamples: model.negativeSamples,
  };
}

export function predictBanditProbability(model: BanditModelParams, features: number[]): number {
  let z = model.bias;
  const len = Math.min(model.weights.length, features.length);
  for (let i = 0; i < len; i++) {
    z += model.weights[i]! * features[i]!;
  }
  return sigmoid(z);
}

/**
 * Diagonal UCB uncertainty / exploration bonus in [0, 0.25].
 * Encourages healthy exploration on uncertain feature directions and decays as samples accumulate.
 */
export function computeExplorationBonus(model: BanditModelParams, features: number[], beta = 0.08): number {
  let varianceSum = 0;
  const len = Math.min(model.gradSqSum.length, features.length);
  for (let i = 0; i < len; i++) {
    const x = features[i]!;
    varianceSum += (x * x) / (model.gradSqSum[i]! + 1);
  }
  return Math.min(0.25, beta * Math.sqrt(varianceSum));
}

/**
 * Online clipped L2-regularized Logistic Regression SGD step (AdaGrad per-feature scaling).
 * Mutates `model` in place for < 1ms on-device latency.
 */
export function updateBanditOnline(
  model: BanditModelParams,
  features: number[],
  outcomeLabel: 0 | 1,
  opts: { learningRate?: number; l2Lambda?: number; sampleWeight?: number } = {},
): { predictedBefore: number; loss: number } {
  const lr = opts.learningRate ?? 0.16;
  const l2 = opts.l2Lambda ?? 0.025;
  const sampleWeight = opts.sampleWeight ?? 1.0;

  const pred = predictBanditProbability(model, features);
  const clippedPred = Math.max(1e-6, Math.min(1 - 1e-6, pred));
  const loss = -(outcomeLabel * Math.log(clippedPred) + (1 - outcomeLabel) * Math.log(1 - clippedPred));
  const error = (pred - outcomeLabel) * sampleWeight;

  const len = Math.min(model.weights.length, features.length);
  for (let i = 0; i < len; i++) {
    const x = features[i]!;
    // Regularize gently toward PRIOR_WEIGHTS to prevent drift on sparse mobile data
    const prior = PRIOR_WEIGHTS[i] ?? 0;
    const grad = Math.max(-2.5, Math.min(2.5, error * x + l2 * (model.weights[i]! - prior)));
    model.gradSqSum[i] = (model.gradSqSum[i] ?? 1) + grad * grad;
    const step = (lr / Math.sqrt(model.gradSqSum[i]!)) * grad;
    model.weights[i] = Math.max(-3.5, Math.min(3.5, model.weights[i]! - step));
  }

  const biasGrad = Math.max(-2.0, Math.min(2.0, error + l2 * 0.5 * model.bias));
  model.bias = Math.max(-2.5, Math.min(2.5, model.bias - (lr * 0.5) * biasGrad));
  model.samplesTrained += 1;
  if (outcomeLabel === 1) model.positiveSamples += 1;
  else model.negativeSamples += 1;

  return { predictedBefore: pred, loss };
}

/**
 * Zone of Proximal Development (ZPD) utility score in [0, 100]:
 * Peaks when predicted solve probability is around p* = 0.66 (challenging yet achievable),
 * boosted by weak-topic growth, spaced-repetition decay, unfinished attempts, and UCB exploration.
 */
export function computeMlCandidateScore(input: {
  stage: MlStage;
  features: number[];
  predictedProb: number;
  explorationBonus: number;
}): number {
  const f = input.features;
  const weakTopic = f[2] ?? 0;
  const decay = f[3] ?? 0;
  const attempted = f[5] ?? 0;
  const goalTopic = f[7] ?? 0;
  const goalBand = f[8] ?? 0;
  const sweetSpot = f[9] ?? 0;
  const feedbackAffinity = f[10] ?? 0;
  const novelty = f[11] ?? 0;

  if (input.stage === 'ML-1') {
    // Stage ML-1: Pure Elo Mastery Sweet Spot + Spaced-Repetition Decay + Weak-Topic Growth
    const raw =
      34 * sweetSpot +
      24 * weakTopic +
      16 * decay +
      16 * attempted +
      10 * goalTopic +
      10 * goalBand +
      8 * novelty;
    return Math.max(1, Math.min(100, Math.round(raw)));
  }

  // Stage ML-2: Calibrated ZPD utility around p* = 0.66 + Pedagogical Priority + UCB Exploration
  const pTarget = 0.66;
  const pDist = (input.predictedProb - pTarget) / 0.66;
  const zpdUtility = Math.max(0, 1 - pDist * pDist);

  const raw =
    36 * zpdUtility +
    20 * weakTopic +
    14 * decay +
    15 * attempted +
    9 * goalTopic +
    8 * goalBand +
    10 * ((feedbackAffinity + 1) / 2) +
    6 * novelty +
    28 * input.explorationBonus;

  return Math.max(1, Math.min(100, Math.round(raw)));
}

export function computeFeatureAttributions(
  model: BanditModelParams,
  features: number[],
  stage: MlStage,
): FeatureAttribution[] {
  const list: FeatureAttribution[] = [];
  for (let i = 0; i < ML_FEATURE_COUNT; i++) {
    const name = ML_FEATURE_NAMES[i]!;
    const value = features[i] ?? 0;
    const weight = stage === 'ML-2' ? (model.weights[i] ?? 0) : (PRIOR_WEIGHTS[i] ?? 0);
    // For pedagogical signals, rank by positive pedagogical impact on candidate relevance
    const contribution =
      i === 2 || i === 3 || i === 5 || i === 7 || i === 9
        ? Number((Math.abs(weight) * value + value * 0.25).toFixed(4))
        : Number((weight * value).toFixed(4));
    const labels = FEATURE_LABELS[name];
    list.push({
      feature: name,
      value,
      weight: Number(weight.toFixed(4)),
      contribution,
      labelEn: labels.en,
      labelAr: labels.ar,
    });
  }

  return list
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, 3);
}

export function formatBilingualRecommendationReason(input: {
  stage: MlStage;
  problemRating: number | null;
  topicFocus: string;
  predictedProb: number;
  attributions: FeatureAttribution[];
  fallbackReasonEn: string;
  fallbackReasonAr?: string;
}): { reasonEn: string; reasonAr: string } {
  const topicAr = localizeTopicTag(input.topicFocus, 'ar');
  if (input.stage === 'ML-0') {
    return {
      reasonEn: input.fallbackReasonEn,
      reasonAr:
        input.fallbackReasonAr ||
        `جرّب موضوع «${topicAr}» بصعوبة ${input.problemRating ?? '—'} ضمن نطاق تدريبك.`,
    };
  }

  const signals = input.attributions.filter((a) => a.contribution > 0).slice(0, 2);
  const topEn = signals.map((a) => a.labelEn).join(' · ');
  const topAr = signals.map((a) => a.labelAr).join(' · ');

  return {
    reasonEn: topEn ? `Why this problem? ${topEn}.` : input.fallbackReasonEn,
    reasonAr: topAr ? `لماذا هذه المسألة؟ ${topAr}.` : input.fallbackReasonAr || `فرصة للتدرب على «${topicAr}».`,
  };
}
