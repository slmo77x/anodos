import type {
  LocaleCode,
  ThemePreference,
} from '@anodos/shared';
import type { SessionTimerState, TrainingGoalConfig } from '@anodos/training';

export type SyncSource = 'none' | 'direct' | 'relay' | 'cache';

export interface LocalAccountRecord {
  handleLower: string;
  handle: string;
  isPrimary: boolean;
  addedAt: string;
  lastOpenedAt: string;
}

export interface LocalPreferencesRecord {
  activeHandle: string | null;
  theme: ThemePreference;
  locale: LocaleCode;
  timezone: string;
  syncIntervalMinutes: number;
  relayFallbackEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  notifyDailyReminder: boolean;
  notifyAchievements: boolean;
  mlEnabled: boolean;
  updatedAt: string;
}

export interface LocalSyncStateRecord {
  handleLower: string;
  profileSyncedAtMs: number;
  ratingSyncedAtMs: number;
  submissionsSyncedAtMs: number;
  lastSubmissionId: number;
  backfillComplete: boolean;
  backfillNextFrom: number;
  pendingSubmissionIds: number[];
  lastSource: SyncSource;
  lastError: string | null;
  updatedAt: string;
}

export interface LocalCatalogSyncState {
  lastSyncedAtMs: number;
  problemCount: number;
  lastSource: SyncSource;
  updatedAt: string;
}

export interface StoredWeeklyPlan {
  id: string;
  handleLower: string;
  weekStartDate: string;
  weekEndDate: string;
  status: string;
  summaryNote: string;
  completedItems: number;
  totalItems: number;
  createdAt: string;
  updatedAt: string;
  items: Array<{
    id: string;
    dayIndex: number;
    scheduledDate: string;
    problemKey: string;
    problemName: string;
    problemRating: number | null;
    tags: string[];
    itemType: string;
    reason: string;
    status: string;
    completedAt: string | null;
    url: string;
  }>;
}

export interface StoredPracticeSession {
  id: string;
  handleLower: string;
  planId: string | null;
  title: string;
  status: SessionTimerState['status'];
  startedAtMs: number;
  targetDurationSec: number;
  pausedAtMs: number | null;
  totalPausedMs: number;
  endedAtMs: number | null;
  problemQueue: Array<{ problemKey: string; solved: boolean; url: string }>;
  solvedKeys: string[];
  notes: string;
  updatedAt: string;
}

export interface StoredSavedProblem {
  handleLower: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  notes: string;
  savedAt: string;
  url: string;
}

export interface StoredAchievementView {
  code: string;
  category: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  tier: 'bronze' | 'silver' | 'gold' | 'obsidian';
  iconKey: string;
  threshold: number;
  progressValue: number;
  targetValue: number;
  progressPct: number;
  unlocked: boolean;
  unlockedAt: string | null;
  isFeatured: boolean;
}

export interface StoredLocalNotification {
  id: string;
  handleLower: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
  achievementAr?: { title: string; body: string };
}

export interface CoachPick {
  id: string;
  handle: string;
  problem: string;
  shown: number;
  rating: number | null;
  difficulty: number;
  tags: string;
  features: string;
  model: string;
  outcome: 'recommended' | 'attempted' | 'solved' | 'unsolved' | 'skipped' | 'expired';
  attempts: string;
  feedback: 'easy' | 'suitable' | 'hard' | 'dismissed' | null;
  answered: number | null;
}

export type MlFeedbackEventType =
  | 'solved_clean'
  | 'solved_struggled'
  | 'too_easy'
  | 'too_hard'
  | 'skipped'
  | 'bookmarked'
  | 'session_completed'
  | 'session_abandoned'
  | 'impression';

export interface MlTopicMasteryRecord {
  handleLower: string;
  tag: string;
  masteryRating: number;
  uncertainty: number;
  halfLifeDays: number;
  attemptsCount: number;
  solvedCount: number;
  lastEventSec: number;
  updatedAt: string;
}

export interface MlFeedbackEventRecord {
  id: string;
  handleLower: string;
  problemKey: string;
  problemRating: number | null;
  tags: string[];
  eventType: MlFeedbackEventType;
  featureVector: number[];
  outcomeLabel: number | null; // 1 = productive/positive, 0 = unproductive/negative, null = passive
  createdAtSec: number;
}

export interface MlModelStateRecord {
  handleLower: string;
  stage: 'ML-0' | 'ML-1' | 'ML-2';
  weights: number[];
  bias: number;
  alpha: number;
  samplesTrained: number;
  positiveSamples: number;
  negativeSamples: number;
  baselineLogLoss: number | null;
  mlLogLoss: number | null;
  baselineNdcg: number | null;
  mlNdcg: number | null;
  updatedAt: string;
}

export interface MlEvalHistoryRecord {
  id: string;
  handleLower: string;
  evaluatedAt: string;
  trainSize: number;
  testSize: number;
  baselineMetrics: Record<string, number>;
  mlMetrics: Record<string, number>;
  promoted: boolean;
}

export interface StoredGoalWithMeta extends TrainingGoalConfig {
  handleLower: string;
  updatedAt: string;
}
