import {
  addCalendarDays,
  diffCalendarDays,
  getMonthKey,
  getTodayLocalDate,
  getWeekStartMonday,
  normalizeTimezone,
  unixSecondsToLocalDate,
  type CfRatingChangeRecord,
  type CfSubmissionRecord,
  type SolvedProblemRecord,
} from '@anodos/shared';

export interface DailyActivityCell {
  localDate: string;
  uniqueSolvedCount: number;
  submissionsCount: number;
  acceptedCount: number;
  contestsCount: number;
  avgDifficulty: number | null;
  maxDifficulty: number | null;
  intensityLevel: 0 | 1 | 2 | 3 | 4;
  solvedKeys: string[];
}

export interface WeeklyTrendPoint {
  weekStart: string;
  uniqueSolved: number;
  activeDays: number;
  submissions: number;
}

export interface MonthlyTrendPoint {
  month: string; // YYYY-MM
  uniqueSolved: number;
  activeDays: number;
  contests: number;
}

export interface CalendarAnalytics {
  timezone: string;
  todayLocalDate: string;
  currentStreak: number;
  isStreakActiveToday: boolean;
  longestStreak: number;
  longestStreakStart: string | null;
  longestStreakEnd: string | null;
  activeDaysTotal: number;
  activeDaysLast7: number;
  activeDaysLast30: number;
  solvedToday: number;
  solvedThisWeek: number;
  solvedThisMonth: number;
  solvedLastMonth: number;
  monthlyComparisonDelta: number;
  bestDay: { localDate: string; uniqueSolvedCount: number } | null;
  firstSolveDate: string | null;
  weeklyTrend: WeeklyTrendPoint[];
  monthlyTrend: MonthlyTrendPoint[];
  yearlyHeatmap: DailyActivityCell[];
  dailyRecords: Record<string, DailyActivityCell>;
}

function toIntensityLevel(uniqueSolvedCount: number): 0 | 1 | 2 | 3 | 4 {
  if (uniqueSolvedCount <= 0) return 0;
  if (uniqueSolvedCount === 1) return 1;
  if (uniqueSolvedCount === 2) return 2;
  if (uniqueSolvedCount <= 4) return 3;
  return 4;
}

function countCurrentStreak(activeDates: ReadonlySet<string>, today: string): number {
  let current = activeDates.has(today) ? today : addCalendarDays(today, -1);
  let count = 0;
  while (activeDates.has(current)) {
    count += 1;
    current = addCalendarDays(current, -1);
  }
  return count;
}

/** Coach progress needs verified solves without building the full heatmap. */
export function computeCoachSolveWindow(solved: SolvedProblemRecord[], timezone: string, nowMs: number) {
  const zone = normalizeTimezone(timezone);
  const today = getTodayLocalDate(zone, nowMs);
  const weekStart = getWeekStartMonday(today);
  const active = new Set<string>();
  let solvedThisWeek = 0;
  for (const problem of solved) {
    const day = unixSecondsToLocalDate(problem.firstAcceptedAt, zone);
    active.add(day);
    if (day >= weekStart && day <= today) solvedThisWeek += 1;
  }
  return { currentStreak: countCurrentStreak(active, today), solvedThisWeek };
}

/**
 * Single authoritative calculation for Calendar, Streaks, Heatmaps, and Consistency Trends.
 * Rules:
 * - Every timestamp is bucketed strictly in the user's configured IANA timezone.
 * - A day counts as "active" for streak purposes when `uniqueSolvedCount >= 1`
 *   (based on `firstAcceptedAt` of each unique solved problem so re-submitting old solves
 *   cannot inflate streaks or solve counts).
 * - `currentStreak` includes consecutive active days ending on `today` OR `yesterday`
 *   so users are not prematurely penalized before completing today's solve; `isStreakActiveToday`
 *   explicitly indicates whether today already has a solve.
 */
export function computeCalendarAnalytics(input: {
  solvedProblems: SolvedProblemRecord[];
  submissions: CfSubmissionRecord[];
  ratingHistory: CfRatingChangeRecord[];
  timezone?: string;
  nowMs?: number;
}): CalendarAnalytics {
  const timezone = normalizeTimezone(input.timezone);
  const nowMs = input.nowMs ?? Date.now();
  const today = getTodayLocalDate(timezone, nowMs);

  interface MutableDay {
    solvedKeys: string[];
    ratedSum: number;
    ratedCount: number;
    maxDifficulty: number | null;
    submissionsCount: number;
    acceptedCount: number;
    contestsCount: number;
  }

  const dayMap = new Map<string, MutableDay>();
  const ensure = (d: string): MutableDay => {
    let entry = dayMap.get(d);
    if (!entry) {
      entry = {
        solvedKeys: [],
        ratedSum: 0,
        ratedCount: 0,
        maxDifficulty: null,
        submissionsCount: 0,
        acceptedCount: 0,
        contestsCount: 0,
      };
      dayMap.set(d, entry);
    }
    return entry;
  };

  for (const sp of input.solvedProblems) {
    const localDate = unixSecondsToLocalDate(sp.firstAcceptedAt, timezone);
    const cell = ensure(localDate);
    cell.solvedKeys.push(sp.problemKey);
    if (typeof sp.problemRating === 'number') {
      cell.ratedSum += sp.problemRating;
      cell.ratedCount += 1;
      cell.maxDifficulty =
        cell.maxDifficulty === null ? sp.problemRating : Math.max(cell.maxDifficulty, sp.problemRating);
    }
  }

  for (const sub of input.submissions) {
    const localDate = unixSecondsToLocalDate(sub.creationTimeSeconds, timezone);
    const cell = ensure(localDate);
    cell.submissionsCount += 1;
    if (sub.verdict === 'OK') {
      cell.acceptedCount += 1;
    }
  }

  for (const rc of input.ratingHistory) {
    const localDate = unixSecondsToLocalDate(rc.ratingUpdateTimeSeconds, timezone);
    const cell = ensure(localDate);
    cell.contestsCount += 1;
  }

  const dailyRecords: Record<string, DailyActivityCell> = {};
  const activeDates: string[] = [];
  let bestDay: { localDate: string; uniqueSolvedCount: number } | null = null;

  for (const [localDate, agg] of dayMap.entries()) {
    const uniqueSolvedCount = agg.solvedKeys.length;
    const cell: DailyActivityCell = {
      localDate,
      uniqueSolvedCount,
      submissionsCount: agg.submissionsCount,
      acceptedCount: agg.acceptedCount,
      contestsCount: agg.contestsCount,
      avgDifficulty: agg.ratedCount > 0 ? Math.round(agg.ratedSum / agg.ratedCount) : null,
      maxDifficulty: agg.maxDifficulty,
      intensityLevel: toIntensityLevel(uniqueSolvedCount),
      solvedKeys: agg.solvedKeys,
    };
    dailyRecords[localDate] = cell;
    if (uniqueSolvedCount > 0) {
      activeDates.push(localDate);
      if (!bestDay || uniqueSolvedCount > bestDay.uniqueSolvedCount || (uniqueSolvedCount === bestDay.uniqueSolvedCount && localDate > bestDay.localDate)) {
        bestDay = { localDate, uniqueSolvedCount };
      }
    }
  }

  activeDates.sort();
  const activeSet = new Set(activeDates);
  const firstSolveDate = activeDates[0] ?? null;

  // Longest streak calculation over sorted unique active dates
  let longestStreak = 0;
  let longestStreakStart: string | null = null;
  let longestStreakEnd: string | null = null;
  let runLen = 0;
  let runStart: string | null = null;
  let prevDate: string | null = null;

  for (const d of activeDates) {
    if (prevDate && diffCalendarDays(prevDate, d) === 1) {
      runLen += 1;
    } else {
      runLen = 1;
      runStart = d;
    }
    if (runLen > longestStreak) {
      longestStreak = runLen;
      longestStreakStart = runStart;
      longestStreakEnd = d;
    }
    prevDate = d;
  }

  // Current streak calculation
  const isStreakActiveToday = activeSet.has(today);
  const currentStreak = countCurrentStreak(activeSet, today);

  // Window summaries
  const weekStart = getWeekStartMonday(today);
  const thisMonth = getMonthKey(today);
  const firstOfThisMonth = `${thisMonth}-01`;
  const lastMonth = getMonthKey(addCalendarDays(firstOfThisMonth, -1));

  let activeDaysLast7 = 0;
  let activeDaysLast30 = 0;
  let solvedThisWeek = 0;
  let solvedThisMonth = 0;
  let solvedLastMonth = 0;

  for (let i = 0; i < 30; i++) {
    const d = addCalendarDays(today, -i);
    if (activeSet.has(d)) {
      activeDaysLast30 += 1;
      if (i < 7) activeDaysLast7 += 1;
    }
  }

  for (const [d, cell] of Object.entries(dailyRecords)) {
    if (d >= weekStart && d <= today) {
      solvedThisWeek += cell.uniqueSolvedCount;
    }
    const mKey = getMonthKey(d);
    if (mKey === thisMonth) solvedThisMonth += cell.uniqueSolvedCount;
    else if (mKey === lastMonth) solvedLastMonth += cell.uniqueSolvedCount;
  }

  const solvedToday = dailyRecords[today]?.uniqueSolvedCount ?? 0;

  // Last 12 ISO weeks trend
  const weeklyTrend: WeeklyTrendPoint[] = [];
  for (let w = 11; w >= 0; w--) {
    const start = addCalendarDays(weekStart, -7 * w);
    let uniqueSolved = 0;
    let activeDays = 0;
    let submissions = 0;
    for (let offset = 0; offset < 7; offset++) {
      const d = addCalendarDays(start, offset);
      const cell = dailyRecords[d];
      if (cell) {
        uniqueSolved += cell.uniqueSolvedCount;
        submissions += cell.submissionsCount;
        if (cell.uniqueSolvedCount > 0) activeDays += 1;
      }
    }
    weeklyTrend.push({ weekStart: start, uniqueSolved, activeDays, submissions });
  }

  // Last 12 months trend
  const monthlyTrend: MonthlyTrendPoint[] = [];
  const [curYearStr, curMonthStr] = thisMonth.split('-');
  const curYear = Number(curYearStr);
  const curMonth = Number(curMonthStr);
  for (let mOffset = 11; mOffset >= 0; mOffset--) {
    const dt = new Date(Date.UTC(curYear, curMonth - 1 - mOffset, 1));
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    let uniqueSolved = 0;
    let activeDays = 0;
    let contests = 0;
    for (const [d, cell] of Object.entries(dailyRecords)) {
      if (d.startsWith(ym)) {
        uniqueSolved += cell.uniqueSolvedCount;
        contests += cell.contestsCount;
        if (cell.uniqueSolvedCount > 0) activeDays += 1;
      }
    }
    monthlyTrend.push({ month: ym, uniqueSolved, activeDays, contests });
  }

  // Yearly 365-day heatmap ending today
  const yearlyHeatmap: DailyActivityCell[] = [];
  for (let offset = 364; offset >= 0; offset--) {
    const localDate = addCalendarDays(today, -offset);
    yearlyHeatmap.push(
      dailyRecords[localDate] ?? {
        localDate,
        uniqueSolvedCount: 0,
        submissionsCount: 0,
        acceptedCount: 0,
        contestsCount: 0,
        avgDifficulty: null,
        maxDifficulty: null,
        intensityLevel: 0,
        solvedKeys: [],
      },
    );
  }

  return {
    timezone,
    todayLocalDate: today,
    currentStreak,
    isStreakActiveToday,
    longestStreak,
    longestStreakStart,
    longestStreakEnd,
    activeDaysTotal: activeDates.length,
    activeDaysLast7,
    activeDaysLast30,
    solvedToday,
    solvedThisWeek,
    solvedThisMonth,
    solvedLastMonth,
    monthlyComparisonDelta: solvedThisMonth - solvedLastMonth,
    bestDay,
    firstSolveDate,
    weeklyTrend,
    monthlyTrend,
    yearlyHeatmap,
    dailyRecords,
  };
}
