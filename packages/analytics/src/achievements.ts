import type { CfRatingChangeRecord, SolvedProblemRecord } from '@anodos/shared';
import type { CalendarAnalytics } from './calendar.js';

export interface AchievementEvaluation {
  code: string;
  progressValue: number;
  targetValue: number;
  progressPct: number;
  unlocked: boolean;
}

export interface AchievementInput {
  solvedProblems: SolvedProblemRecord[];
  ratingHistory: CfRatingChangeRecord[];
  calendar: CalendarAnalytics;
  friendsCount: number;
  arenaWinsCount: number;
}

/**
 * Deterministic evaluator for all 28 ANODOS seeded achievements across 7 categories.
 * Backed solely by verified Codeforces & ANODOS database telemetry.
 */
export function evaluateAllAchievements(input: AchievementInput): AchievementEvaluation[] {
  const uniqueSolved = input.solvedProblems.length;
  const maxDiff = input.solvedProblems.reduce(
    (m, p) => (typeof p.problemRating === 'number' && p.problemRating > m ? p.problemRating : m),
    0,
  );
  const firstTryCount = input.solvedProblems.filter((p) => p.attemptsBeforeAc === 0).length;
  const upsolveCount = input.solvedProblems.filter((p) => p.isUpsolve).length;

  const tagCounts = new Map<string, number>();
  for (const sp of input.solvedProblems) {
    for (const t of sp.tags) {
      const k = t.trim().toLowerCase();
      tagCounts.set(k, (tagCounts.get(k) ?? 0) + 1);
    }
  }

  const dpCount = tagCounts.get('dp') ?? 0;
  const graphsCount = Math.max(
    tagCounts.get('graphs') ?? 0,
    tagCounts.get('dfs and similar') ?? 0,
    tagCounts.get('shortest paths') ?? 0,
  );
  const dsCount = tagCounts.get('data structures') ?? 0;
  const mathCount = (tagCounts.get('math') ?? 0) + (tagCounts.get('number theory') ?? 0);
  const breadthTopicsAt5 = [...tagCounts.values()].filter((c) => c >= 5).length;

  const contestCount = input.ratingHistory.length;
  const maxSingleGain = input.ratingHistory.reduce(
    (m, r) => (r.oldRating > 0 ? Math.max(m, r.newRating - r.oldRating) : m),
    0,
  );
  const bestDailySolves = input.calendar.bestDay?.uniqueSolvedCount ?? 0;
  const bestStreak = Math.max(input.calendar.currentStreak, input.calendar.longestStreak);

  const rules: Array<[string, number, number]> = [
    // Consistency
    ['streak_3', bestStreak, 3],
    ['streak_7', bestStreak, 7],
    ['streak_30', bestStreak, 30],
    ['active_days_100', input.calendar.activeDaysTotal, 100],
    // Solving
    ['solved_10', uniqueSolved, 10],
    ['solved_50', uniqueSolved, 50],
    ['solved_150', uniqueSolved, 150],
    ['solved_500', uniqueSolved, 500],
    ['solved_1000', uniqueSolved, 1000],
    // Difficulty
    ['diff_1200', maxDiff, 1200],
    ['diff_1600', maxDiff, 1600],
    ['diff_1900', maxDiff, 1900],
    ['diff_2200', maxDiff, 2200],
    // Topics
    ['topic_dp_20', dpCount, 20],
    ['topic_graphs_20', graphsCount, 20],
    ['topic_ds_20', dsCount, 20],
    ['topic_math_20', mathCount, 20],
    ['topic_breadth_8', breadthTopicsAt5, 8],
    // Contests
    ['contest_first', contestCount, 1],
    ['contest_10', contestCount, 10],
    ['contest_50', contestCount, 50],
    ['upsolve_15', upsolveCount, 15],
    // Personal Records
    ['rating_gain_100', maxSingleGain, 100],
    ['daily_record_5', bestDailySolves, 5],
    ['first_try_25', firstTryCount, 25],
    // Social
    ['social_first_friend', input.friendsCount, 1],
    ['social_arena_win_1', input.arenaWinsCount, 1],
    ['social_arena_win_10', input.arenaWinsCount, 10],
  ];

  return rules.map(([code, progressValue, targetValue]) => {
    const safeProgress = Math.max(0, progressValue);
    const unlocked = safeProgress >= targetValue;
    const progressPct = Math.min(100, Math.round((safeProgress / targetValue) * 100));
    return {
      code,
      progressValue: safeProgress,
      targetValue,
      progressPct,
      unlocked,
    };
  });
}
