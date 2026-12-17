import {
  buildCodeforcesProblemUrl,
  getRankByOfficialName,
  getTodayLocalDate,
  parseProblemKey,
  type CfUserProfile,
  type CodeforcesRankInfo,
  type DataFreshnessMeta,
  type SolvedProblemRecord,
} from '@anodos/shared';
import {
  computeAscentPath,
  computeCalendarAnalytics,
  computeProblemAnalytics,
  computeRatingAnalytics,
  computeTopicAnalytics,
  type AnalyticsTimeRange,
  type AscentPathVisualization,
  type CalendarAnalytics,
  type ProblemAnalytics,
  type RatingAnalytics,
  type TopicAnalytics,
} from '@anodos/analytics';
import type { AnodosLocalRepository, LocalSyncService, SyncSource } from '@anodos/local-core';
import { localizeTopicTag } from '@anodos/training';

export interface LocalDashboardView {
  profile: CfUserProfile;
  rankInfo: CodeforcesRankInfo;
  dailyProgress: {
    solvedToday: number;
    currentStreak: number;
    isStreakActiveToday: boolean;
    longestStreak: number;
    solvedThisWeek: number;
    weeklyGoalTarget: number;
    weeklyGoalPct: number;
    activeDaysLast30: number;
    activeDaysTotal: number;
    timezone: string;
    dailyMission: {
      title: string;
      titleAr?: string;
      suggestedTopicTag?: string;
      problemKey?: string;
      problemName?: string;
      problemRating?: number | null;
      status: string;
      url?: string;
    } | null;
  };
  performance: {
    currentRating: number | null;
    personalGoal: number | null;
    maxRating: number | null;
    recentRatingChange: number | null;
    contestsParticipated: number;
    uniqueSolvedCount: number;
    totalSubmissions: number;
    avgSolvedDifficulty: number | null;
    upsolvedCount: number;
    ratingSparkline: RatingAnalytics['history'];
    recentSolves: Array<SolvedProblemRecord & { url: string }>;
  };
  smartRecommendation: {
    recommendedTopic: { tag: string; uniqueSolved: number; practicePriorityScore: number } | null;
  };
  ascentPath: AscentPathVisualization;
  freshness: DataFreshnessMeta & { syncSource: SyncSource };
}

/**
 * Local Data First Dashboard loader.
 * Reads materialized snapshots directly from SQLite (`local_analytics_cache`) in <2ms warm.
 * Only triggers an inline sync when the handle has zero local records yet.
 */
export async function loadLocalDashboard(
  repo: AnodosLocalRepository,
  syncService: LocalSyncService,
  handle: string,
  timezone: string,
): Promise<LocalDashboardView> {
  let profile = await repo.getCfProfile(handle);
  if (!profile) {
    await syncService.syncHandle(handle, { force: true, timezone });
    profile = await repo.getCfProfile(handle);
  }
  if (!profile) {
    throw new Error(`No local or live data available for "${handle}".`);
  }

  const nowMs = Date.now();
  const todayKey = getTodayLocalDate(timezone, nowMs);

  const cached = await repo.getOrComputeCachedAnalytics<Omit<LocalDashboardView, 'freshness'>>(
    handle,
    `mobile_dashboard:v3:${timezone}`,
    `tz:${timezone}|day:${todayKey}`,
    async () => {
      const latestProfile = (await repo.getCfProfile(handle)) ?? profile!;
      const [ratings, submissions, solved, goal, plan] = await Promise.all([
        repo.getRatingHistory(handle),
        repo.getSubmissions(handle),
        repo.getSolvedProblems(handle),
        repo.getGoal(handle),
        repo.getActiveWeeklyPlan(handle),
      ]);

      const rating = computeRatingAnalytics(latestProfile, ratings, 'ALL', nowMs);
      const problems = computeProblemAnalytics(solved, submissions);
      const calendar = computeCalendarAnalytics({
        solvedProblems: solved,
        submissions,
        ratingHistory: ratings,
        timezone,
        nowMs,
      });
      const topics = computeTopicAnalytics(solved, submissions, latestProfile.rating, nowMs);
      const ascentPath = computeAscentPath({
        profile: latestProfile,
        solvedProblems: solved,
        ratingHistory: ratings,
        calendar,
      });

      const weeklyGoalTarget = goal?.weeklySolveTarget ?? 10;
      const solvedThisWeek = calendar.solvedThisWeek;
      const weeklyGoalPct = Math.min(100, Math.round((solvedThisWeek / Math.max(1, weeklyGoalTarget)) * 100));

      const nextPending = plan?.items.find((it) => it.status === 'pending') ?? null;
      const topWeak = topics.weakestCoreTopics[0] ?? null;
      const weakTag = topWeak?.tag ?? 'dp';

      const dailyMission = nextPending
        ? {
            title: `${nextPending.problemKey} · ${nextPending.problemName}`,
            titleAr: `${nextPending.problemKey} · ${nextPending.problemName}`,
            problemKey: nextPending.problemKey,
            problemName: nextPending.problemName,
            problemRating: nextPending.problemRating,
            status: nextPending.status,
            url: nextPending.url,
          }
        : {
            title: `Solve 1 ${weakTag} problem near your rating band`,
            titleAr: `حل مسألة واحدة في ${localizeTopicTag(weakTag, 'ar')} ضمن نطاق تقييمك`,
            suggestedTopicTag: weakTag,
            status: 'suggested',
          };

      const recentSolves = solved.slice(0, 8).map((sp) => ({
        ...sp,
        url: buildCodeforcesProblemUrl(parseProblemKey(sp.problemKey)),
      }));

      return {
        profile: latestProfile,
        rankInfo: getRankByOfficialName(latestProfile.rank, latestProfile.rating),
        dailyProgress: {
          solvedToday: calendar.solvedToday,
          currentStreak: calendar.currentStreak,
          isStreakActiveToday: calendar.isStreakActiveToday,
          longestStreak: calendar.longestStreak,
          solvedThisWeek,
          weeklyGoalTarget,
          weeklyGoalPct,
          activeDaysLast30: calendar.activeDaysLast30,
          activeDaysTotal: calendar.activeDaysTotal,
          timezone: calendar.timezone,
          dailyMission,
        },
        performance: {
          currentRating: rating.currentRating,
          personalGoal: goal?.targetRating ?? null,
          maxRating: rating.maxRating,
          recentRatingChange: rating.recentRatingChange,
          contestsParticipated: rating.contestsParticipated,
          uniqueSolvedCount: problems.uniqueSolvedCount,
          totalSubmissions: problems.totalSubmissions,
          avgSolvedDifficulty: problems.avgSolvedDifficulty,
          upsolvedCount: problems.upsolvedCount,
          ratingSparkline: rating.history.slice(-16),
          recentSolves,
        },
        smartRecommendation: {
          recommendedTopic: topWeak
            ? {
                tag: topWeak.tag,
                uniqueSolved: topWeak.uniqueSolved,
                practicePriorityScore: topWeak.practicePriorityScore,
              }
            : null,
        },
        ascentPath,
      };
    },
  );

  if (!cached) {
    throw new Error(`No local or live data available for "${handle}".`);
  }
  const freshness = await repo.buildFreshness(handle);
  return { ...cached, freshness };
}

export async function loadLocalFullAnalytics(
  repo: AnodosLocalRepository,
  syncService: LocalSyncService,
  handle: string,
  timezone: string,
  range: AnalyticsTimeRange,
): Promise<{
  rating: RatingAnalytics;
  problems: ProblemAnalytics;
  topics: TopicAnalytics;
  calendar: CalendarAnalytics;
  ascentPath: AscentPathVisualization;
  freshness: DataFreshnessMeta & { syncSource: SyncSource };
}> {
  let data = await repo.getFullAnalyticsData(handle, timezone, range);
  if (!data) {
    await syncService.syncHandle(handle, { force: true, timezone });
    data = await repo.getFullAnalyticsData(handle, timezone, range);
  }
  if (!data) throw new Error(`No local analytics available for "${handle}".`);
  return data;
}

export async function loadLocalCalendar(
  repo: AnodosLocalRepository,
  syncService: LocalSyncService,
  handle: string,
  timezone: string,
) {
  let data = await repo.getCalendarData(handle, timezone);
  if (!data) {
    await syncService.syncHandle(handle, { force: true, timezone });
    data = await repo.getCalendarData(handle, timezone);
  }
  if (!data) throw new Error(`No local calendar available for "${handle}".`);
  return data;
}

export async function loadLocalPublicProfile(
  repo: AnodosLocalRepository,
  syncService: LocalSyncService,
  handle: string,
  timezone: string,
) {
  let data = await repo.getPublicProfileData(handle, timezone);
  if (!data) {
    await syncService.syncHandle(handle, { force: true, timezone });
    data = await repo.getPublicProfileData(handle, timezone);
  }
  if (!data) throw new Error(`Profile "${handle}" could not be loaded.`);
  return data;
}
