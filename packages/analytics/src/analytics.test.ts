import { describe, expect, it } from 'vitest';
import type { CfRatingChangeRecord, CfSubmissionRecord, CfUserProfile, SolvedProblemRecord } from '@anodos/shared';
import {
  computeAscentIndex,
  computeAscentPath,
  computeCalendarAnalytics,
  computeProblemAnalytics,
  computeRatingAnalytics,
  computeTopicAnalytics,
  evaluateAllAchievements,
} from './index.js';

function makeSolved(key: string, tsSec: number, rating: number | null, tags: string[], opts: Partial<SolvedProblemRecord> = {}): SolvedProblemRecord {
  const [c, idx] = key.split('-');
  return {
    problemKey: key,
    contestId: Number(c),
    problemIndex: idx ?? 'A',
    problemName: `Problem ${key}`,
    problemRating: rating,
    tags,
    firstAcceptedAt: tsSec,
    firstSubmissionId: tsSec,
    attemptsBeforeAc: opts.attemptsBeforeAc ?? 0,
    totalAttempts: opts.totalAttempts ?? 1,
    isUpsolve: opts.isUpsolve ?? false,
  };
}

describe('@anodos/analytics — Streaks, Timezones, Metrics, Ascent Path & Achievements', () => {
  it('computes accurate streaks across timezones and preserves streak when solved yesterday', () => {
    // Anchor now: 2026-06-10T12:00:00Z
    const nowMs = Date.UTC(2026, 5, 10, 12, 0, 0);
    // Solve 1: 2026-06-07T22:30:00Z -> UTC: June 7, Asia/Riyadh (+3): June 8!
    // Solve 2: 2026-06-08T22:30:00Z -> UTC: June 8, Asia/Riyadh (+3): June 9!
    // Solve 3: 2026-06-09T20:00:00Z -> UTC: June 9, Asia/Riyadh (+3): June 9 (same day in Riyadh!)
    const solved: SolvedProblemRecord[] = [
      makeSolved('1900-A', Math.floor(Date.UTC(2026, 5, 7, 22, 30, 0) / 1000), 800, ['greedy']),
      makeSolved('1900-B', Math.floor(Date.UTC(2026, 5, 8, 22, 30, 0) / 1000), 1200, ['dp']),
      makeSolved('1900-C', Math.floor(Date.UTC(2026, 5, 9, 20, 0, 0) / 1000), 1400, ['trees']),
    ];

    const utcCal = computeCalendarAnalytics({
      solvedProblems: solved,
      submissions: [],
      ratingHistory: [],
      timezone: 'UTC',
      nowMs,
    });
    expect(utcCal.todayLocalDate).toBe('2026-06-10');
    expect(utcCal.isStreakActiveToday).toBe(false);
    // June 7, 8, 9 -> 3-day streak ending yesterday!
    expect(utcCal.currentStreak).toBe(3);
    expect(utcCal.longestStreak).toBe(3);

    const riyadhCal = computeCalendarAnalytics({
      solvedProblems: solved,
      submissions: [],
      ratingHistory: [],
      timezone: 'Asia/Riyadh',
      nowMs,
    });
    // In Riyadh: June 8 and June 9 -> 2-day streak ending yesterday!
    expect(riyadhCal.currentStreak).toBe(2);
    expect(riyadhCal.activeDaysTotal).toBe(2);
  });

  it('breaks current streak when there is a gap > 1 day before today', () => {
    const nowMs = Date.UTC(2026, 5, 10, 12, 0, 0);
    const solved = [
      makeSolved('1900-A', Math.floor(Date.UTC(2026, 5, 5, 10, 0, 0) / 1000), 900, ['math']),
      makeSolved('1900-B', Math.floor(Date.UTC(2026, 5, 6, 10, 0, 0) / 1000), 1000, ['math']),
      makeSolved('1900-C', Math.floor(Date.UTC(2026, 5, 7, 10, 0, 0) / 1000), 1100, ['math']),
    ];
    const cal = computeCalendarAnalytics({ solvedProblems: solved, submissions: [], ratingHistory: [], timezone: 'UTC', nowMs });
    expect(cal.currentStreak).toBe(0);
    expect(cal.longestStreak).toBe(3);
  });

  it('computes accurate difficulty, verdicts, rating, topics, Ascent Path, and handles unrated beginners safely', () => {
    const nowMs = Date.UTC(2026, 5, 10, 12, 0, 0);
    const profile: CfUserProfile = {
      handle: 'alex_cp',
      handleLower: 'alex_cp',
      avatar: null,
      titlePhoto: null,
      rating: 1685,
      maxRating: 1742,
      rank: 'expert',
      maxRank: 'expert',
      contribution: 5,
      friendOfCount: 10,
      organization: null,
      country: null,
      city: null,
      registrationTimeSeconds: null,
      lastOnlineTimeSeconds: null,
      lastSyncedAt: new Date(nowMs).toISOString(),
      syncStatus: 'fresh',
    };
    const ratings: CfRatingChangeRecord[] = [
      { contestId: 1850, contestName: 'Round 890 (Initial)', rank: 1200, ratingUpdateTimeSeconds: 1690000000, oldRating: 0, newRating: 1450 },
      { contestId: 1900, contestName: 'Round 911', rank: 900, ratingUpdateTimeSeconds: 1700000000, oldRating: 1450, newRating: 1600 },
      { contestId: 1955, contestName: 'Round 938', rank: 300, ratingUpdateTimeSeconds: 1710000000, oldRating: 1600, newRating: 1742 },
      { contestId: 1980, contestName: 'Round 950', rank: 800, ratingUpdateTimeSeconds: 1720000000, oldRating: 1742, newRating: 1685 },
    ];
    const solved = [
      makeSolved('1900-A', 1781000000, 1200, ['greedy']),
      makeSolved('1900-B', 1781086400, 1600, ['dp'], { attemptsBeforeAc: 2, totalAttempts: 3, isUpsolve: true }),
      makeSolved('2080-A', 1781172800, null, []), // unrated & untagged
    ];
    const subs: CfSubmissionRecord[] = [
      { cfSubmissionId: 1, contestId: 1900, problemIndex: 'A', problemKey: '1900-A', problemName: 'A', problemRating: 1200, tags: ['greedy'], verdict: 'OK', programmingLanguage: 'C++20', creationTimeSeconds: 1781000000, participantType: 'PRACTICE' },
      { cfSubmissionId: 2, contestId: 1900, problemIndex: 'B', problemKey: '1900-B', problemName: 'B', problemRating: 1600, tags: ['dp'], verdict: 'WRONG_ANSWER', programmingLanguage: 'C++20', creationTimeSeconds: 1781086000, participantType: 'PRACTICE' },
      { cfSubmissionId: 3, contestId: 1900, problemIndex: 'B', problemKey: '1900-B', problemName: 'B', problemRating: 1600, tags: ['dp'], verdict: 'OK', programmingLanguage: 'C++20', creationTimeSeconds: 1781086400, participantType: 'PRACTICE' },
      { cfSubmissionId: 4, contestId: 2080, problemIndex: 'A', problemKey: '2080-A', problemName: 'Unrated', problemRating: null, tags: [], verdict: 'OK', programmingLanguage: 'C++20', creationTimeSeconds: 1781172800, participantType: 'PRACTICE' },
    ];

    const probStats = computeProblemAnalytics(solved, subs);
    expect(probStats.uniqueSolvedCount).toBe(3);
    expect(probStats.totalSubmissions).toBe(4);
    expect(probStats.avgSolvedDifficulty).toBe(1400); // avg of 1200 & 1600 only!
    expect(probStats.unratedSolvedCount).toBe(1);
    expect(probStats.upsolvedCount).toBe(1);

    const ratingStats = computeRatingAnalytics(profile, ratings, 'ALL', nowMs);
    expect(ratingStats.recentRatingChange).toBe(-57);
    expect(ratingStats.biggestGain?.delta).toBe(150);

    const topicStats = computeTopicAnalytics(solved, subs, profile.rating, nowMs);
    expect(topicStats.weakestCoreTopics.length).toBeGreaterThan(0);

    const cal = computeCalendarAnalytics({ solvedProblems: solved, submissions: subs, ratingHistory: ratings, timezone: 'UTC', nowMs });
    const ascent = computeAscentPath({ profile, solvedProblems: solved, ratingHistory: ratings, calendar: cal });
    expect(ascent.nodes.some((n) => n.category === 'peak')).toBe(true);

    // Beginner with zero solves produces clean nulls, zero NaNs
    const emptyProb = computeProblemAnalytics([], []);
    expect(emptyProb.avgSolvedDifficulty).toBeNull();
    expect(emptyProb.acceptanceRatePct).toBeNull();

    // Achievements evaluation
    const achs = evaluateAllAchievements({
      solvedProblems: solved,
      ratingHistory: ratings,
      calendar: cal,
      friendsCount: 2,
      arenaWinsCount: 1,
    });
    expect(achs.length).toBe(28);
    expect(achs.find((a) => a.code === 'diff_1600')?.unlocked).toBe(true);
    expect(achs.find((a) => a.code === 'rating_gain_100')?.unlocked).toBe(true);
    expect(achs.find((a) => a.code === 'social_arena_win_1')?.unlocked).toBe(true);
    expect(achs.find((a) => a.code === 'solved_1000')?.unlocked).toBe(false);
  });

  it('scores harder consistent solving higher than low-difficulty spam on the multi-factor Ascent Index', () => {
    const hardConsistent = computeAscentIndex({
      solvedInWindow: [
        makeSolved('2000-D', 1781000000, 1800, ['dp'], { isUpsolve: true }),
        makeSolved('2000-E', 1781086400, 1900, ['graphs'], { isUpsolve: true }),
        makeSolved('2000-F', 1781172800, 1700, ['trees']),
      ],
      activeDaysInWindow: 3,
      contestsInWindow: 1,
      userRating: 1700,
    });

    const spam800 = computeAscentIndex({
      solvedInWindow: [
        makeSolved('1900-A', 1781000000, 800, ['implementation']),
        makeSolved('1901-A', 1781000100, 800, ['implementation']),
        makeSolved('1902-A', 1781000200, 800, ['implementation']),
        makeSolved('1903-A', 1781000300, 800, ['implementation']),
      ],
      activeDaysInWindow: 1,
      contestsInWindow: 0,
      userRating: 1000,
    });

    expect(hardConsistent.score).toBeGreaterThan(spam800.score);
  });
});
