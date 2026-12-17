import type { RecommendedProblem, TrainingGoalConfig } from '@anodos/training';
import type {
  MlFeedbackEventRecord,
  MlModelStateRecord,
  MlTopicMasteryRecord,
} from '@anodos/local-core';
import type { CatalogProblem, CfSubmissionRecord, SolvedProblemRecord } from '@anodos/shared';

export type MlStage = 'ML-0' | 'ML-1' | 'ML-2';

export const ML_FEATURE_NAMES = [
  'ratingDeltaNorm',
  'topicMasteryDeltaNorm',
  'weakTopicPriority',
  'spacedRepetitionDecay',
  'recentVerdictFrustration',
  'attemptedUnsolvedBonus',
  'recentMomentum',
  'goalTopicAlignment',
  'goalBandAlignment',
  'difficultySweetSpot',
  'feedbackAffinity',
  'noveltyScore',
] as const;

export type MlFeatureName = (typeof ML_FEATURE_NAMES)[number];

export const ML_FEATURE_COUNT = ML_FEATURE_NAMES.length;

/**
 * Configurable multi-criteria data sufficiency & quality thresholds.
 * Prevents premature personalization on noisy or tiny single-topic profiles.
 */
export interface MlMaturityThresholds {
  // ML-1 (Per-Topic Elo Mastery + Spaced Repetition Decay)
  ml1MinUniqueSolves: number;
  ml1MinRatedSolves: number;
  ml1MinDistinctTags: number;
  ml1MinTagEntropy: number;

  // ML-2 (Online L2-Regularized Logistic Bandit)
  ml2MinUniqueSolves: number;
  ml2MinRatedSolves: number;
  ml2MinDistinctTags: number;
  ml2MinTagEntropy: number;
  ml2MinLabeledOutcomes: number;
  ml2MinPositiveOutcomes: number;
  ml2MinNegativeOutcomes: number;
  ml2RequireValidationPass: boolean;
  ml2ValidationMaxLogLossDelta: number;
}

export const DEFAULT_ML_MATURITY_THRESHOLDS: MlMaturityThresholds = {
  ml1MinUniqueSolves: 12,
  ml1MinRatedSolves: 8,
  ml1MinDistinctTags: 3,
  ml1MinTagEntropy: 0.85,

  ml2MinUniqueSolves: 30,
  ml2MinRatedSolves: 20,
  ml2MinDistinctTags: 5,
  ml2MinTagEntropy: 1.35,
  ml2MinLabeledOutcomes: 18,
  ml2MinPositiveOutcomes: 6,
  ml2MinNegativeOutcomes: 4,
  ml2RequireValidationPass: true,
  ml2ValidationMaxLogLossDelta: 0.015,
};

export interface MlDataMaturityReport {
  eligibleStage: MlStage;
  uniqueSolves: number;
  ratedSolves: number;
  distinctTags: number;
  tagEntropy: number;
  labeledOutcomes: number;
  positiveOutcomes: number;
  negativeOutcomes: number;
  blockingReasonsEn: string[];
  blockingReasonsAr: string[];
}

export interface TopicMasteryState {
  tag: string;
  masteryRating: number;
  uncertainty: number;
  halfLifeDays: number;
  attemptsCount: number;
  solvedCount: number;
  lastEventSec: number;
}

export interface ChronologicalOutcomeExample {
  problemKey: string;
  problemRating: number | null;
  tags: string[];
  timestampSec: number;
  outcomeLabel: 0 | 1; // 1 = productive solve / bookmark / clean mastery, 0 = unproductive / too_hard / too_easy / abandoned
  source: 'submission' | 'feedback';
  featureVector: number[];
}

export interface BanditModelParams {
  weights: number[];
  bias: number;
  gradSqSum: number[]; // Diagonal AdaGrad / exploration count proxy
  samplesTrained: number;
  positiveSamples: number;
  negativeSamples: number;
}

export interface FeatureAttribution {
  feature: MlFeatureName;
  value: number;
  weight: number;
  contribution: number;
  labelEn: string;
  labelAr: string;
}

export interface MlRecommendedProblem extends RecommendedProblem {
  evidence: {
    adaptation?: { n:number; wins:number; attempts:number; recent_n:number; recent_wins:number; adjustment:number };
    rating: number | null; sample: number; solved: number; daysAway: number | null;
    feedbackShift: number; shortSession: boolean; priorFails: number; target: number;
    intent: 'retry' | 'foundation' | 'review' | 'explore' | 'challenge' | 'practice';
  };
  mlStage: MlStage;
  baselineScore: number;
  mlScore: number;
  blendedScore: number;
  predictedSolveProb: number;
  confidence: number; // internal heuristic, never a probability
  explorationBonus: number;
  featureVector: number[];
  topAttributions: FeatureAttribution[];
  reasonEn: string;
  reasonAr: string;
}

export interface TemporalEvalMetrics {
  hitAt5: number;
  hitAt10: number;
  ndcgAt10: number;
  brierScore: number;
  logLoss: number;
  topicGapClosureRate: number;
  duplicateSolvedRate: number;
  avgInferenceLatencyMs: number;
  avgOnlineUpdateLatencyMs: number;
}

export interface TemporalBacktestResult {
  trainSize: number;
  testSize: number;
  baseline: TemporalEvalMetrics;
  ml: TemporalEvalMetrics;
  promoted: boolean;
  promotionReason: string;
}

export interface OnDeviceMlEngineInput {
  legacyOnly?: boolean;
  ratingHistory?: import('@anodos/shared').CfRatingChangeRecord[];
  picks?: import('@anodos/local-core').CoachPick[];
  handle: string;
  userRating: number | null;
  solvedProblems: SolvedProblemRecord[];
  submissions: CfSubmissionRecord[];
  catalog: CatalogProblem[];
  feedbackEvents: MlFeedbackEventRecord[];
  goal?: Partial<TrainingGoalConfig> | null;
  previouslyRecommendedKeys?: ReadonlySet<string>;
  existingModelState?: MlModelStateRecord | null;
  mlEnabled?: boolean;
  thresholds?: Partial<MlMaturityThresholds>;
  nowSec?: number;
  limit?: number;
}

export interface OnDeviceMlEngineOutput {
  stage: MlStage;
  alpha: number; // Blending weight [0..0.70]; 0 means 100% baseline heuristic
  maturity: MlDataMaturityReport;
  topicMasteries: MlTopicMasteryRecord[];
  modelState: MlModelStateRecord;
  backtest: TemporalBacktestResult | null;
  recommendations: MlRecommendedProblem[];
  inferenceLatencyMs: number;
  trainingLatencyMs: number;
  statusLabelEn: string;
  statusLabelAr: string;
}
