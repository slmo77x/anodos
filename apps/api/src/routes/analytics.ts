import { Hono } from 'hono';
import {
  AppError,
  buildCodeforcesProblemUrl,
  getRankByOfficialName,
  normalizeHandle,
  normalizeTimezone,
} from '@anodos/shared';
import { cfHandleSchema } from '@anodos/validation';
import type { CodeforcesClient } from '@anodos/codeforces';
import {
  computeAscentPath,
  computeCalendarAnalytics,
  computeProblemAnalytics,
  computeRatingAnalytics,
  computeTopicAnalytics,
  type AnalyticsTimeRange,
} from '@anodos/analytics';
import type { Env } from '../env.js';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { optionalAuth } from '../middleware/auth.js';
import { syncCodeforcesHandle } from '../services/cf-sync.js';
import { getUserPreferences } from '../services/auth.js';

export function createAnalyticsRoutes(getCfClient?: (env: Env) => CodeforcesClient) {
  const router = new Hono<AuthMiddlewareEnv>();

  function parseHandle(raw: string): string {
    const parsed = cfHandleSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid handle', 400);
    }
    return parsed.data;
  }

  function parseRange(raw?: string): AnalyticsTimeRange {
    if (raw === '3M' || raw === '6M' || raw === '1Y' || raw === 'ALL') return raw;
    return 'ALL';
  }

  async function resolveTimezone(c: { env: Env; req: { query: (k: string) => string | undefined }; get: (k: 'user') => AuthMiddlewareEnv['Variables']['user'] }): Promise<string> {
    const queryTz = c.req.query('tz');
    if (queryTz) return normalizeTimezone(queryTz);
    const authUser = c.get('user');
    if (authUser) {
      const prefs = await getUserPreferences(c.env.DB, authUser.id);
      return normalizeTimezone(prefs.timezone);
    }
    return 'UTC';
  }

  // Persist recent 60 days of timezone aggregates into activity_aggregates (single source of truth)
  async function persistRecentAggregates(
    db: Env['DB'],
    handleLower: string,
    timezone: string,
    dailyRecords: ReturnType<typeof computeCalendarAnalytics>['dailyRecords'],
  ): Promise<void> {
    const entries = Object.values(dailyRecords)
      .sort((a, b) => b.localDate.localeCompare(a.localDate))
      .slice(0, 60);
    if (entries.length === 0) return;

    const stmts = entries.map((cell) =>
      db
        .prepare(
          `INSERT INTO activity_aggregates (
             handle_lower, timezone, local_date, unique_solved_count, submissions_count,
             accepted_count, contests_count, avg_difficulty
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(handle_lower, timezone, local_date) DO UPDATE SET
             unique_solved_count = excluded.unique_solved_count,
             submissions_count = excluded.submissions_count,
             accepted_count = excluded.accepted_count,
             contests_count = excluded.contests_count,
             avg_difficulty = excluded.avg_difficulty`,
        )
        .bind(
          handleLower,
          timezone,
          cell.localDate,
          cell.uniqueSolvedCount,
          cell.submissionsCount,
          cell.acceptedCount,
          cell.contestsCount,
          cell.avgDifficulty,
        ),
    );
    await db.batch(stmts);
  }

  // Home Dashboard Aggregated Endpoint
  router.get('/dashboard/:handle', optionalAuth, async (c) => {
    const handle = parseHandle(c.req.param('handle'));
    const force = c.req.query('refresh') === 'true';
    const timezone = await resolveTimezone(c);

    const synced = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      force,
      cfClient: getCfClient?.(c.env),
    });

    const calendar = computeCalendarAnalytics({
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      ratingHistory: synced.ratingHistory,
      timezone,
    });
    const ratingAnalytics = computeRatingAnalytics(synced.profile, synced.ratingHistory, 'ALL');
    const problemAnalytics = computeProblemAnalytics(synced.solvedProblems, synced.submissions);
    const topicAnalytics = computeTopicAnalytics(synced.solvedProblems, synced.submissions, synced.profile.rating);
    const ascentPath = computeAscentPath({
      profile: synced.profile,
      solvedProblems: synced.solvedProblems,
      ratingHistory: synced.ratingHistory,
      calendar,
    });

    await persistRecentAggregates(c.env.DB, synced.profile.handleLower, timezone, calendar.dailyRecords).catch(() => {});

    // Check active user training goal & today's mission if authenticated and matching handle
    const authUser = c.get('user');
    let weeklyGoalTarget = 10;
    let dailyMission: {
      title: string;
      problemKey?: string;
      problemName?: string;
      problemRating?: number | null;
      status: string;
      url?: string;
    } | null = null;

    if (authUser && authUser.handleLower === synced.profile.handleLower) {
      const goal = await c.env.DB.prepare(
        'SELECT weekly_solve_target FROM training_goals WHERE user_id = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1',
      )
        .bind(authUser.id)
        .first<{ weekly_solve_target: number }>();
      if (goal) weeklyGoalTarget = goal.weekly_solve_target;

      const missionRow = await c.env.DB.prepare(
        `SELECT tpi.problem_key, tpi.problem_name, tpi.problem_rating, tpi.status, tpi.reason
         FROM training_plan_items tpi
         JOIN training_plans tp ON tp.id = tpi.plan_id
         WHERE tp.user_id = ? AND tp.status = 'active' AND tpi.status = 'pending'
         ORDER BY tpi.scheduled_date ASC, tpi.day_index ASC
         LIMIT 1`,
      )
        .bind(authUser.id)
        .first<Record<string, unknown>>();

      if (missionRow) {
        const key = String(missionRow.problem_key);
        const [cidStr, idx] = key.split('-');
        dailyMission = {
          title: String(missionRow.reason ?? 'Scheduled Daily Mission'),
          problemKey: key,
          problemName: String(missionRow.problem_name),
          problemRating: typeof missionRow.problem_rating === 'number' ? missionRow.problem_rating : null,
          status: String(missionRow.status),
          url: buildCodeforcesProblemUrl({ contestId: Number(cidStr) || null, index: idx ?? 'A' }),
        };
      }
    }

    const focusTopic = topicAnalytics.weakestCoreTopics[0] ?? null;
    if (!dailyMission && focusTopic) {
      dailyMission = {
        title: `Solve 1 ${focusTopic.tag} problem near your rating band`,
        status: calendar.solvedToday > 0 ? 'completed' : 'pending',
      };
    }

    const recentSolves = synced.solvedProblems.slice(0, 6).map((sp) => ({
      ...sp,
      url: buildCodeforcesProblemUrl({ contestId: sp.contestId, index: sp.problemIndex }),
    }));

    return c.json({
      profile: synced.profile,
      rankInfo: getRankByOfficialName(synced.profile.rank, synced.profile.rating),
      dailyProgress: {
        solvedToday: calendar.solvedToday,
        currentStreak: calendar.currentStreak,
        isStreakActiveToday: calendar.isStreakActiveToday,
        longestStreak: calendar.longestStreak,
        solvedThisWeek: calendar.solvedThisWeek,
        weeklyGoalTarget,
        weeklyGoalPct: Math.min(100, Math.round((calendar.solvedThisWeek / Math.max(1, weeklyGoalTarget)) * 100)),
        activeDaysLast30: calendar.activeDaysLast30,
        activeDaysTotal: calendar.activeDaysTotal,
        timezone: calendar.timezone,
        dailyMission,
      },
      performance: {
        currentRating: ratingAnalytics.currentRating,
        maxRating: ratingAnalytics.maxRating,
        recentRatingChange: ratingAnalytics.recentRatingChange,
        contestsParticipated: ratingAnalytics.contestsParticipated,
        uniqueSolvedCount: problemAnalytics.uniqueSolvedCount,
        totalSubmissions: problemAnalytics.totalSubmissions,
        avgSolvedDifficulty: problemAnalytics.avgSolvedDifficulty,
        upsolvedCount: problemAnalytics.upsolvedCount,
        ratingSparkline: ratingAnalytics.history.slice(-15),
        difficultyDistribution: problemAnalytics.difficultyDistribution,
        recentSolves,
      },
      smartRecommendation: {
        recommendedTopic: focusTopic,
        strongestTopics: topicAnalytics.strongestTopics.slice(0, 3),
      },
      ascentPath,
      freshness: synced.freshness,
    });
  });

  // Full Performance Intelligence Analytics Endpoint
  router.get('/full/:handle', optionalAuth, async (c) => {
    const handle = parseHandle(c.req.param('handle'));
    const range = parseRange(c.req.query('range'));
    const force = c.req.query('refresh') === 'true';
    const timezone = await resolveTimezone(c);

    const synced = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      force,
      cfClient: getCfClient?.(c.env),
    });

    const calendar = computeCalendarAnalytics({
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      ratingHistory: synced.ratingHistory,
      timezone,
    });
    const rating = computeRatingAnalytics(synced.profile, synced.ratingHistory, range);
    const problems = computeProblemAnalytics(synced.solvedProblems, synced.submissions);
    const topics = computeTopicAnalytics(synced.solvedProblems, synced.submissions, synced.profile.rating);
    const ascentPath = computeAscentPath({
      profile: synced.profile,
      solvedProblems: synced.solvedProblems,
      ratingHistory: synced.ratingHistory,
      calendar,
    });

    return c.json({
      profile: synced.profile,
      rankInfo: getRankByOfficialName(synced.profile.rank, synced.profile.rating),
      range,
      rating,
      problems,
      topics,
      calendar: {
        timezone: calendar.timezone,
        todayLocalDate: calendar.todayLocalDate,
        currentStreak: calendar.currentStreak,
        isStreakActiveToday: calendar.isStreakActiveToday,
        longestStreak: calendar.longestStreak,
        longestStreakStart: calendar.longestStreakStart,
        longestStreakEnd: calendar.longestStreakEnd,
        activeDaysTotal: calendar.activeDaysTotal,
        activeDaysLast7: calendar.activeDaysLast7,
        activeDaysLast30: calendar.activeDaysLast30,
        solvedToday: calendar.solvedToday,
        solvedThisWeek: calendar.solvedThisWeek,
        solvedThisMonth: calendar.solvedThisMonth,
        solvedLastMonth: calendar.solvedLastMonth,
        monthlyComparisonDelta: calendar.monthlyComparisonDelta,
        bestDay: calendar.bestDay,
        firstSolveDate: calendar.firstSolveDate,
        weeklyTrend: calendar.weeklyTrend,
        monthlyTrend: calendar.monthlyTrend,
        yearlyHeatmap: calendar.yearlyHeatmap,
      },
      ascentPath,
      freshness: synced.freshness,
    });
  });

  // Dedicated Activity Calendar & Ascent Path Endpoint
  router.get('/calendar/:handle', optionalAuth, async (c) => {
    const handle = parseHandle(c.req.param('handle'));
    const timezone = await resolveTimezone(c);
    const synced = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      cfClient: getCfClient?.(c.env),
    });

    const calendar = computeCalendarAnalytics({
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      ratingHistory: synced.ratingHistory,
      timezone,
    });
    const ascentPath = computeAscentPath({
      profile: synced.profile,
      solvedProblems: synced.solvedProblems,
      ratingHistory: synced.ratingHistory,
      calendar,
    });

    return c.json({
      handle: synced.profile.handle,
      calendar,
      ascentPath,
      freshness: synced.freshness,
    });
  });

  // Privacy-Aware Public Profile & Shareable Card Telemetry
  router.get('/public-profile/:handle', optionalAuth, async (c) => {
    const handle = parseHandle(c.req.param('handle'));
    const handleLower = normalizeHandle(handle);
    const viewer = c.get('user');

    // Check if an ANODOS account exists for this handle and inspect privacy preferences
    const anodosUser = await c.env.DB.prepare(
      `SELECT u.id, u.handle, u.display_name, u.profile_visibility, u.is_cf_verified,
              p.show_rating_public, p.show_activity_public, p.timezone
       FROM users u
       LEFT JOIN user_preferences p ON p.user_id = u.id
       WHERE u.handle_lower = ? AND u.status = 'active'`,
    )
      .bind(handleLower)
      .first<Record<string, unknown>>();

    const isOwner = Boolean(viewer && anodosUser && viewer.id === String(anodosUser.id));
    let isFriend = false;
    if (viewer && anodosUser && !isOwner) {
      const [a, b] = viewer.id < String(anodosUser.id) ? [viewer.id, String(anodosUser.id)] : [String(anodosUser.id), viewer.id];
      const f = await c.env.DB.prepare('SELECT 1 as ok FROM friendships WHERE user_a_id = ? AND user_b_id = ?')
        .bind(a, b)
        .first();
      isFriend = Boolean(f);
    }

    const visibility = String(anodosUser?.profile_visibility ?? 'public');
    if (anodosUser && !isOwner && (visibility === 'private' || (visibility === 'friends' && !isFriend))) {
      return c.json({
        isPrivate: true,
        handle: String(anodosUser.handle),
        displayName: String(anodosUser.display_name),
        visibility,
      });
    }

    const timezone = normalizeTimezone((anodosUser?.timezone as string | undefined) ?? c.req.query('tz') ?? 'UTC');
    const synced = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      cfClient: getCfClient?.(c.env),
    });

    const calendar = computeCalendarAnalytics({
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      ratingHistory: synced.ratingHistory,
      timezone,
    });
    const problems = computeProblemAnalytics(synced.solvedProblems, synced.submissions);
    const showRating = isOwner || !anodosUser || Number(anodosUser.show_rating_public ?? 1) === 1;
    const showActivity = isOwner || !anodosUser || Number(anodosUser.show_activity_public ?? 1) === 1;

    // Fetch featured unlocked achievements if ANODOS user exists
    let featuredAchievements: Array<Record<string, unknown>> = [];
    if (anodosUser) {
      const { results } = await c.env.DB.prepare(
        `SELECT a.code, a.category, a.title_en, a.title_ar, a.tier, a.icon_key, ua.unlocked_at, ua.is_featured
         FROM user_achievements ua
         JOIN achievements a ON a.code = ua.achievement_code
         WHERE ua.user_id = ? AND ua.unlocked_at IS NOT NULL
         ORDER BY ua.is_featured DESC, ua.unlocked_at DESC
         LIMIT 6`,
      )
        .bind(String(anodosUser.id))
        .all<Record<string, unknown>>();
      featuredAchievements = results ?? [];
    }

    return c.json({
      isPrivate: false,
      anodosUserId: anodosUser ? String(anodosUser.id) : null,
      displayName: anodosUser ? String(anodosUser.display_name) : synced.profile.handle,
      isCfVerified: anodosUser ? Number(anodosUser.is_cf_verified) === 1 : false,
      profile: {
        ...synced.profile,
        rating: showRating ? synced.profile.rating : null,
        maxRating: showRating ? synced.profile.maxRating : null,
      },
      rankInfo: showRating ? getRankByOfficialName(synced.profile.rank, synced.profile.rating) : null,
      shareCardStats: {
        handle: synced.profile.handle,
        rating: showRating ? synced.profile.rating : null,
        maxRating: showRating ? synced.profile.maxRating : null,
        rank: showRating ? synced.profile.rank : null,
        uniqueSolvedCount: problems.uniqueSolvedCount,
        avgDifficulty: problems.avgSolvedDifficulty,
        currentStreak: showActivity ? calendar.currentStreak : null,
        longestStreak: showActivity ? calendar.longestStreak : null,
        activeDaysTotal: showActivity ? calendar.activeDaysTotal : null,
        contestsParticipated: synced.ratingHistory.length,
        verifiedAt: synced.freshness.lastSyncedAt,
      },
      featuredAchievements,
      freshness: synced.freshness,
    });
  });

  return router;
}
