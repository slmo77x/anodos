export type ContestAnalysisState = 'pending' | 'ready' | 'updated';

export type ContestParticipationType = 'official' | 'virtual' | 'out_of_competition' | 'practice';

export type RankReliability = 'official' | 'standings' | 'unavailable';

export type ContestProblemStatus = 'solved' | 'attempted' | 'unattempted';

export type DifficultyBandRelative = 'easy' | 'medium' | 'hard' | 'unrated';

export type EvidenceSufficiency = 'insufficient' | 'emerging' | 'supported';

export type ContestErrorPatternCode =
  | 'wrong_answer_pattern'
  | 'tle_pattern'
  | 'mle_pattern'
  | 'runtime_error_pattern'
  | 'compilation_error_pattern'
  | 'unsolved_multi_attempt'
  | 'repeated_topic_struggle'
  | 'difficulty_mismatch'
  | 'time_pressure_signal';

export interface ContestMetaRecord {
  contestId: number;
  name: string;
  type: string;
  phase: 'BEFORE' | 'CODING' | 'PENDING_SYSTEM_TEST' | 'SYSTEM_TEST' | 'FINISHED' | string;
  durationSeconds: number;
  startTimeSeconds: number | null;
  updatedAt: string;
}

export interface ContestProblemMeta {
  contestId: number;
  problemIndex: string;
  problemKey: string;
  name: string;
  /** Problem difficulty rating from Codeforces (distinct from user rating; may be null) */
  problemRating: number | null;
  tags: string[];
  points: number | null;
}

export interface ContestSubmissionEvent {
  cfSubmissionId: number;
  contestId: number;
  problemIndex: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  verdict: string;
  programmingLanguage: string;
  creationTimeSeconds: number;
  relativeTimeSeconds: number | null;
  participantType: string;
  passedTestCount: number | null;
  timeConsumedMillis: number | null;
  memoryConsumedBytes: number | null;
}

export interface VerdictHistogram {
  OK: number;
  WA: number;
  TLE: number;
  MLE: number;
  RE: number;
  CE: number;
  TESTING: number;
  OTHER: number;
}

export interface ContestProblemOutcome {
  problemIndex: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  status: ContestProblemStatus;
  /** Number of submissions during contest participation (official/virtual) */
  contestAttempts: number;
  /** Number of rejected attempts prior to AC during contest */
  rejectedAttempts: number;
  verdicts: VerdictHistogram;
  firstSubmitRelSec: number | null;
  acceptedRelSec: number | null;
  /** Expected solve probability based on user's PRE-contest rating vs problem difficulty rating */
  expectedSolveProb: number | null;
  relativeBand: DifficultyBandRelative;
  /** True when solved later in PRACTICE mode after the contest (strictly separated from contest solves) */
  upsolvedAfterContest: boolean;
  upsolvedAtSec: number | null;
  practiceAttemptsAfter: number;
  url: string;
  submissionsTimeline: Array<{
    cfSubmissionId: number;
    verdict: string;
    relativeTimeSeconds: number | null;
    creationTimeSeconds: number;
    passedTestCount: number | null;
    participantType: string;
  }>;
}

export interface ContestTimelinePoint {
  relativeTimeSeconds: number;
  /** Older snapshots may lack this field and stored zero for unknown timing. */
  timingKnown?: boolean;
  creationTimeSeconds: number;
  problemIndex: string;
  problemKey: string;
  verdict: string;
  cumulativeSolved: number;
  problemRating: number | null;
}

export interface ContestErrorSignal {
  code: ContestErrorPatternCode;
  severity: 'low' | 'medium' | 'high';
  count: number;
  affectedProblemKeys: string[];
  affectedTopics: string[];
  titleEn: string;
  titleAr: string;
  detailEn: string;
  detailAr: string;
  /** Explicit transparency note: verdict/timing telemetry only, never asserts exact source code bugs */
  telemetryDisclaimerEn: string;
  telemetryDisclaimerAr: string;
}

export interface ContestTopicPerformance {
  tag: string;
  solved: number;
  attemptedUnsolved: number;
  unattempted: number;
  totalAttempts: number;
  waCount: number;
  tleCount: number;
  avgProblemRating: number | null;
}

export interface ContestDifficultyComparison {
  preContestUserRating: number | null;
  avgSolvedDifficulty: number | null;
  maxSolvedDifficulty: number | null;
  avgFailedDifficulty: number | null;
  expectedSolves: number | null;
  actualSolves: number;
  performanceDelta: number | null; // actual - expected
  ratedProblemsCount: number;
  unratedProblemsCount: number;
}

export interface ContestAnalysis {
  handleLower: string;
  contestId: number;
  contestName: string;
  contestType: string;
  phase: string;
  startTimeSeconds: number | null;
  endTimeSeconds: number | null;
  durationSeconds: number;
  participationType: ContestParticipationType;
  rated: boolean;
  rank: number | null;
  rankReliability: RankReliability;
  /** User rating BEFORE contest (never confused with problem difficulty ratings) */
  oldUserRating: number | null;
  /** User rating AFTER contest (null for unrated/virtual) */
  newUserRating: number | null;
  userRatingDelta: number | null;

  // Phased Analysis Metadata
  analysisState: ContestAnalysisState;
  analysisVersion: number;
  inputFingerprint: string;
  analyzedAt: string;
  isPreliminary: boolean;
  hasPendingVerdicts: boolean;
  hasMissingProblemRatings: boolean;
  hasMissingProblemTags: boolean;
  standingsAvailable: boolean;
  missingDataNotesEn: string[];
  missingDataNotesAr: string[];

  // Breakdowns
  solvedCount: number;
  attemptedUnsolvedCount: number;
  unattemptedCount: number;
  upsolvedAfterCount: number;
  totalContestSubmissions: number;
  verdictTotals: VerdictHistogram;
  problems: ContestProblemOutcome[];
  timeline: ContestTimelinePoint[];
  topicBreakdown: ContestTopicPerformance[];
  difficultyComparison: ContestDifficultyComparison;
  errorSignals: ContestErrorSignal[];

  // Bilingual Post-Contest Review Summary
  reviewHeadlineEn: string;
  reviewHeadlineAr: string;
  reviewSummaryEn: string;
  reviewSummaryAr: string;
  recommendedNextTopics: string[];
}

export interface CrossContestWeaknessFinding {
  id: string;
  topic: string;
  difficultyBand: DifficultyBandRelative;
  contestsInvolved: number;
  encounters: number;
  solvedCount: number;
  failedCount: number;
  smoothedStruggleRate: number; // 0..1 Bayesian posterior failure rate
  confidence: number; // 0..1 calibrated confidence
  sufficiency: EvidenceSufficiency;
  messageEn: string;
  messageAr: string;
  evidenceSummaryEn: string;
  evidenceSummaryAr: string;
  targetMinRating: number;
  targetMaxRating: number;
}

export interface CrossContestPatternReport {
  handleLower: string;
  cutoffTimeSeconds: number;
  contestsAnalyzed: number;
  officialContestsCount: number;
  virtualContestsCount: number;
  /** Only findings with sufficiency === 'supported' are promoted as actionable claims */
  supportedWeaknesses: CrossContestWeaknessFinding[];
  /** Emerging or insufficient-evidence topics kept strictly separate with transparency */
  emergingObservations: CrossContestWeaknessFinding[];
  recurringErrors: Array<{
    code: ContestErrorPatternCode;
    contestsAffected: number;
    totalOccurrences: number;
    labelEn: string;
    labelAr: string;
  }>;
  insufficientDataNoticeEn: string | null;
  insufficientDataNoticeAr: string | null;
}

export interface UpsolveRecommendation {
  contestId: number;
  contestName: string;
  problemKey: string;
  problemIndex: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  attemptsInContest: number;
  lastVerdictInContest: string | null;
  priorityScore: number;
  url: string;
  reasonEn: string;
  reasonAr: string;
  gainEn: string;
  gainAr: string;
}

export interface FocusedTrainingPlanItem {
  dayIndex: number;
  scheduledDate: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  itemType: 'upsolve' | 'mission' | 'review';
  reason: string;
  reasonAr: string;
  gainEn: string;
  gainAr: string;
  url: string;
}

export interface FocusedTrainingPlan {
  topic: string;
  difficultyBand: DifficultyBandRelative;
  weekStartDate: string;
  weekEndDate: string;
  summaryNote: string;
  summaryNoteAr: string;
  rationaleEn: string;
  rationaleAr: string;
  items: FocusedTrainingPlanItem[];
}

export interface ContestImprovementTrend {
  hasEnoughContests: boolean;
  earlierWindowCount: number;
  recentWindowCount: number;
  earlierAvgSolves: number | null;
  recentAvgSolves: number | null;
  solvesDelta: number | null;
  earlierWaPerSolve: number | null;
  recentWaPerSolve: number | null;
  earlierAvgSolvedDiff: number | null;
  recentAvgSolvedDiff: number | null;
  topicTrends: Array<{
    topic: string;
    earlierSuccessRate: number;
    recentSuccessRate: number;
    deltaPct: number;
    direction: 'improving' | 'steady' | 'declining';
  }>;
  summaryEn: string;
  summaryAr: string;
}

export interface ContestFetchState {
  handleLower: string;
  contestId: number;
  lastAttemptAtMs: number;
  failureCount: number;
  nextRetryAtMs: number;
  standingsAvailable: boolean;
  lastError: string | null;
}
