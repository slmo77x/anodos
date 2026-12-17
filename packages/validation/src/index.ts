import { z } from 'zod';

/**
 * Codeforces handle rules: 3..24 characters, ASCII letters, digits, underscore, hyphen, dot.
 * (Some legacy handles can be 2 chars, so we allow 2..32 safely while rejecting injection chars.)
 */
export const cfHandleSchema = z
  .string()
  .trim()
  .min(2, 'Codeforces handle must be at least 2 characters')
  .max(32, 'Codeforces handle must be at most 32 characters')
  .regex(/^[A-Za-z0-9_.-]+$/, 'Handle may only contain letters, digits, underscores, dots, and hyphens');

export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Invalid IANA timezone identifier' },
  );

export const oidcStartSchema = z.object({
  codeChallenge: z.string().min(43).max(128).regex(/^[A-Za-z0-9_-]+$/),
  mobileRedirectUri: z
    .string()
    .url()
    .refine(
      (u) =>
        u.startsWith('anodos://') ||
        u.startsWith('exp://') ||
        u.startsWith('http://localhost:') ||
        u.startsWith('https://'),
      { message: 'Unsupported redirect URI scheme' },
    )
    .optional(),
});

export const oidcExchangeSchema = z.object({
  ticket: z.string().min(16).max(256).optional(),
  code: z.string().min(4).max(1024).optional(),
  state: z.string().min(16).max(256),
  codeVerifier: z.string().min(43).max(128).regex(/^[A-Za-z0-9_.-~]+$/),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
}).refine((v) => Boolean(v.ticket || v.code), {
  message: 'Either ticket or authorization code is required',
});

export const updatePreferencesSchema = z.object({
  theme: z.enum(['system', 'dark', 'light']).optional(),
  locale: z.enum(['en', 'ar']).optional(),
  timezone: timezoneSchema.optional(),
  profileVisibility: z.enum(['public', 'friends', 'private']).optional(),
  displayName: z.string().trim().min(1).max(60).optional(),
  showRatingPublic: z.boolean().optional(),
  showActivityPublic: z.boolean().optional(),
  allowChallenges: z.boolean().optional(),
  notifyChallenges: z.boolean().optional(),
  notifyGoals: z.boolean().optional(),
  notifyAchievements: z.boolean().optional(),
  notifyWeeklySummary: z.boolean().optional(),
  notifyTrainingReminders: z.boolean().optional(),
  quietHoursStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  quietHoursEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  expoPushToken: z.string().trim().max(256).nullable().optional(),
});

export const trainingGoalSchema = z.object({
  targetRating: z.number().int().min(800).max(4000),
  dailyMinutes: z.number().int().min(15).max(480),
  trainingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  weakTopics: z.array(z.string().trim().min(1).max(50)).max(12).default([]),
  preferredMinRating: z.number().int().min(800).max(3500),
  preferredMaxRating: z.number().int().min(800).max(3500),
  contestPrepGoal: z.string().trim().max(200).optional().default(''),
  weeklySolveTarget: z.number().int().min(1).max(100).optional().default(10),
}).refine((g) => g.preferredMinRating <= g.preferredMaxRating, {
  message: 'preferredMinRating must be <= preferredMaxRating',
});

export const startPracticeSessionSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  planId: z.string().uuid().optional().nullable(),
  targetDurationSec: z.number().int().min(300).max(28800), // 5 min to 8 hours
  problemKeys: z.array(z.string().trim().min(2).max(64)).min(1).max(20),
});

export const updatePracticeSessionSchema = z.object({
  action: z.enum(['pause', 'resume', 'end', 'abandon', 'notes', 'sync']),
  notes: z.string().max(4000).optional(),
});

export const saveProblemSchema = z.object({
  problemKey: z.string().trim().min(2).max(64),
  problemName: z.string().trim().min(1).max(200),
  problemRating: z.number().int().min(800).max(3500).nullable().optional(),
  tags: z.array(z.string().trim().max(50)).max(20).optional().default([]),
  notes: z.string().max(2000).optional().default(''),
});

export const friendRequestSchema = z.object({
  targetHandle: cfHandleSchema.optional(),
  targetUserId: z.string().uuid().optional(),
}).refine((d) => Boolean(d.targetHandle || d.targetUserId), {
  message: 'Either targetHandle or targetUserId is required',
});

export const createSquadSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).optional().default(''),
  visibility: z.enum(['public', 'invite_only']).default('invite_only'),
  weeklyGoalSolves: z.number().int().min(1).max(500).default(25),
});

export const joinSquadSchema = z.object({
  inviteCode: z.string().trim().min(4).max(32),
});

export const createChallengeSchema = z.object({
  opponentUserId: z.string().uuid().optional(),
  opponentHandle: cfHandleSchema.optional(),
  squadId: z.string().uuid().optional().nullable(),
  difficultyMin: z.number().int().min(800).max(3500).default(800),
  difficultyMax: z.number().int().min(800).max(3500).default(1600),
  topics: z.array(z.string().trim().min(1).max(50)).max(8).default([]),
  problemCount: z.number().int().min(1).max(6).default(3),
  durationMinutes: z.number().int().min(15).max(240).default(60),
  rematchOfId: z.string().uuid().optional().nullable(),
}).refine((c) => c.difficultyMin <= c.difficultyMax, {
  message: 'difficultyMin must be <= difficultyMax',
}).refine((c) => Boolean(c.opponentUserId || c.opponentHandle), {
  message: 'An opponent must be specified',
});

export const challengeRespondSchema = z.object({
  decision: z.enum(['accept', 'decline']),
});

export const createAbuseReportSchema = z.object({
  targetType: z.enum(['user', 'challenge', 'squad']),
  targetId: z.string().trim().min(1).max(120),
  reason: z.enum(['cheating_suspected', 'harassment', 'impersonation', 'spam', 'other']),
  details: z.string().trim().max(1500).optional().default(''),
});

export const adminUpdateUserSchema = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  role: z.enum(['user', 'moderator', 'admin']).optional(),
});

export const adminResolveReportSchema = z.object({
  status: z.enum(['reviewing', 'resolved', 'dismissed']),
  resolutionNote: z.string().trim().max(1000).optional().default(''),
});

export const adminServiceConfigSchema = z.object({
  key: z.string().trim().min(1).max(80).regex(/^[a-z0-9_.-]+$/),
  value: z.unknown(),
});
