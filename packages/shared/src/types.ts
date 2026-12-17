export type UserRole = 'user' | 'moderator' | 'admin';
export type UserStatus = 'active' | 'suspended' | 'deleted';
export type ProfileVisibility = 'public' | 'friends' | 'private';
export type ThemePreference = 'system' | 'dark' | 'light';
export type LocaleCode = 'en' | 'ar';

export interface UserSummary {
  id: string;
  handle: string;
  displayName: string;
  role: UserRole;
  profileVisibility: ProfileVisibility;
  isCfVerified: boolean;
  avatar?: string | null;
  rating?: number | null;
  maxRating?: number | null;
  rank?: string | null;
}

export interface UserPreferences {
  userId: string;
  theme: ThemePreference;
  locale: LocaleCode;
  timezone: string;
  showRatingPublic: boolean;
  showActivityPublic: boolean;
  allowChallenges: boolean;
  notifyChallenges: boolean;
  notifyGoals: boolean;
  notifyAchievements: boolean;
  notifyWeeklySummary: boolean;
  notifyTrainingReminders: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  expoPushToken: string | null;
}

export interface CfUserProfile {
  handle: string;
  handleLower: string;
  avatar: string | null;
  titlePhoto: string | null;
  rating: number | null;
  maxRating: number | null;
  rank: string | null;
  maxRank: string | null;
  contribution: number;
  friendOfCount: number;
  organization: string | null;
  country: string | null;
  city: string | null;
  registrationTimeSeconds: number | null;
  lastOnlineTimeSeconds: number | null;
  lastSyncedAt: string | null;
  syncStatus: 'fresh' | 'stale' | 'syncing' | 'error';
  lastError?: string | null;
}

export interface CfSubmissionRecord {
  cfSubmissionId: number;
  contestId: number | null;
  problemIndex: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  verdict: string;
  programmingLanguage: string;
  creationTimeSeconds: number;
  participantType: string;
}

export interface SolvedProblemRecord {
  problemKey: string;
  contestId: number | null;
  problemIndex: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  firstAcceptedAt: number;
  firstSubmissionId: number;
  attemptsBeforeAc: number;
  totalAttempts: number;
  isUpsolve: boolean;
}

export interface CfRatingChangeRecord {
  contestId: number;
  contestName: string;
  rank: number;
  ratingUpdateTimeSeconds: number;
  oldRating: number;
  newRating: number;
}

export interface CatalogProblem {
  problemKey: string;
  contestId: number;
  problemIndex: string;
  name: string;
  rating: number | null;
  tags: string[];
  solvedCount: number;
}

export interface DataFreshnessMeta {
  lastSyncedAt: string | null;
  isStale: boolean;
  source: 'live' | 'cache' | 'stale-fallback';
  warning?: string | null;
}
