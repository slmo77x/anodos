import { describe, expect, it, vi } from 'vitest';
import type { CatalogProblem, CfSubmissionRecord, SolvedProblemRecord } from '@anodos/shared';
import {
  computeRecommendations,
  computeTimerSnapshot,
  endSessionTimer,
  generateGroundedCoachInsight,
  generateWeeklyTrainingPlan,
  pauseSessionTimer,
  reconcilePlanItemsWithSolves,
  resumeSessionTimer,
  type SessionTimerState,
} from './index.js';

const sampleCatalog: CatalogProblem[] = [
  { problemKey: '1900-A', contestId: 1900, problemIndex: 'A', name: 'Solved Already', rating: 1400, tags: ['dp'], solvedCount: 9000 },
  { problemKey: '1900-B', contestId: 1900, problemIndex: 'B', name: 'Attempted DP', rating: 1500, tags: ['dp'], solvedCount: 7000 },
  { problemKey: '1900-C', contestId: 1900, problemIndex: 'C', name: 'Weak Graph', rating: 1500, tags: ['graphs'], solvedCount: 6500 },
  { problemKey: '1900-D', contestId: 1900, problemIndex: 'D', name: 'Stretch Trees', rating: 1700, tags: ['trees'], solvedCount: 4000 },
  { problemKey: '1900-E', contestId: 1900, problemIndex: 'E', name: 'Way Too Hard', rating: 2600, tags: ['dp'], solvedCount: 400 },
  { problemKey: '1900-F', contestId: 1900, problemIndex: 'F', name: 'Core Binary Search', rating: 1400, tags: ['binary search'], solvedCount: 8200 },
];

describe('@anodos/training — Recommender, Weekly Planner, Background-Resilient Timer & Coach', () => {
  it('excludes solved problems, prioritizes unfinished attempts & weak topics, and penalizes repeats', () => {
    const solved: SolvedProblemRecord[] = [
      {
        problemKey: '1900-A',
        contestId: 1900,
        problemIndex: 'A',
        problemName: 'Solved Already',
        problemRating: 1400,
        tags: ['dp'],
        firstAcceptedAt: 1760000000,
        firstSubmissionId: 1,
        attemptsBeforeAc: 0,
        totalAttempts: 1,
        isUpsolve: false,
      },
    ];
    const submissions: CfSubmissionRecord[] = [
      {
        cfSubmissionId: 2,
        contestId: 1900,
        problemIndex: 'B',
        problemKey: '1900-B',
        problemName: 'Attempted DP',
        problemRating: 1500,
        tags: ['dp'],
        verdict: 'WRONG_ANSWER',
        programmingLanguage: 'C++20',
        creationTimeSeconds: 1761000000,
        participantType: 'PRACTICE',
      },
    ];

    const recs = computeRecommendations({
      userRating: 1500,
      solvedProblems: solved,
      submissions,
      catalog: sampleCatalog,
      goal: {
        targetRating: 1700,
        weakTopics: ['graphs'],
        preferredMinRating: 1300,
        preferredMaxRating: 1750,
      },
    });

    // Solved 1900-A and out-of-band 2600 problem 1900-E must be excluded
    expect(recs.find((r) => r.problemKey === '1900-A')).toBeUndefined();
    expect(recs.find((r) => r.problemKey === '1900-E')).toBeUndefined();
    // Unfinished attempted problem 1900-B should be #1 with RETRY_ATTEMPTED
    expect(recs[0]?.problemKey).toBe('1900-B');
    expect(recs[0]?.reasonCode).toBe('RETRY_ATTEMPTED');
    // Weak topic graphs problem should be labeled WEAK_TOPIC_GROWTH
    expect(recs.find((r) => r.problemKey === '1900-C')?.reasonCode).toBe('WEAK_TOPIC_GROWTH');

    // Past recommendation penalty drops repeated problem score
    const recsWithRepeat = computeRecommendations({
      userRating: 1500,
      solvedProblems: solved,
      submissions,
      catalog: sampleCatalog,
      goal: { preferredMinRating: 1300, preferredMaxRating: 1750, weakTopics: ['graphs'] },
      previouslyRecommendedKeys: new Set(['1900-B']),
    });
    expect(recsWithRepeat.find((r) => r.problemKey === '1900-B')!.score).toBeLessThan(recs[0]!.score);
  });

  it('generates weekly training plan on configured days and auto-reconciles verified Codeforces solves', () => {
    const plan = generateWeeklyTrainingPlan({
      userRating: 1500,
      solvedProblems: [],
      submissions: [],
      catalog: sampleCatalog,
      goal: {
        targetRating: 1700,
        dailyMinutes: 60,
        trainingDays: [1, 3, 5], // Mon, Wed, Fri
        weakTopics: ['graphs', 'dp'],
        preferredMinRating: 1300,
        preferredMaxRating: 1750,
        weeklySolveTarget: 4,
      },
      timezone: 'UTC',
      nowMs: Date.UTC(2026, 5, 10, 12, 0, 0),
    });

    expect(plan.items.length).toBeGreaterThanOrEqual(3);
    // Day indices 0 (Mon), 2 (Wed), 4 (Fri) only!
    for (const item of plan.items) {
      expect([0, 2, 4]).toContain(item.dayIndex);
    }

    const firstKey = plan.items[0]!.problemKey;
    const reconciled = reconcilePlanItemsWithSolves(plan.items, [
      {
        problemKey: firstKey,
        contestId: 1900,
        problemIndex: 'B',
        problemName: 'Solved',
        problemRating: 1500,
        tags: ['dp'],
        firstAcceptedAt: 1781100000,
        firstSubmissionId: 99999,
        attemptsBeforeAc: 0,
        totalAttempts: 1,
        isUpsolve: false,
      },
    ]);
    expect(reconciled.newlyVerifiedKeys).toEqual([firstKey]);
    expect(reconciled.updatedItems[0]?.status).toBe('completed');
    expect(reconciled.updatedItems[0]?.verifiedSubmissionId).toBe(99999);
  });

  it('enforces exact timer math across pause, app backgrounding, and returning hours after expiry', () => {
    const t0 = 1_700_000_000_000;
    let timer: SessionTimerState = {
      status: 'active',
      startedAtMs: t0,
      targetDurationSec: 2700, // 45 minutes
      pausedAtMs: null,
      totalPausedMs: 0,
      endedAtMs: null,
    };

    // After 10 min active -> 600s elapsed, 2100s remaining
    expect(computeTimerSnapshot(timer, t0 + 600_000)).toMatchObject({
      elapsedSec: 600,
      remainingSec: 2100,
      isExpired: false,
    });

    // Pause at 10 min, leave phone locked for 3 HOURS, then inspect -> STILL 600s elapsed!
    timer = pauseSessionTimer(timer, t0 + 600_000);
    expect(computeTimerSnapshot(timer, t0 + 600_000 + 3 * 3_600_000)).toMatchObject({
      elapsedSec: 600,
      remainingSec: 2100,
      isExpired: false,
    });

    // Resume after 3h pause, work 15 more min -> exact 25 min (1500s) elapsed!
    timer = resumeSessionTimer(timer, t0 + 600_000 + 3 * 3_600_000);
    expect(computeTimerSnapshot(timer, t0 + 600_000 + 3 * 3_600_000 + 900_000)).toMatchObject({
      elapsedSec: 1500,
      remainingSec: 1200,
      isExpired: false,
    });

    // Leave app closed for 10 HOURS (past deadline) and end session -> MUST cap strictly at 2700s, NOT 10 hours!
    const wayLater = t0 + 14 * 3_600_000;
    const expiredSnap = computeTimerSnapshot(timer, wayLater);
    expect(expiredSnap.elapsedSec).toBe(2700);
    expect(expiredSnap.remainingSec).toBe(0);
    expect(expiredSnap.isExpired).toBe(true);

    const ended = endSessionTimer(timer, wayLater, 'completed');
    const finalSnap = computeTimerSnapshot(ended, wayLater + 50_000_000);
    expect(finalSnap.recordedDurationSec).toBe(2700);
    expect(finalSnap.status).toBe('completed');
  });

  it('produces grounded deterministic coach insights without requiring any external AI API key', async () => {
    const insight = await generateGroundedCoachInsight({
      stats: {
        handle: 'alex_cp',
        currentRating: 1685,
        targetRating: 1900,
        uniqueSolvedCount: 140,
        currentStreak: 4,
        solvedThisWeek: 5,
        weeklyGoalTarget: 10,
        avgSolvedDifficulty: 1520,
        weakestTopics: ['dp', 'graphs'],
        strongestTopics: ['greedy', 'math'],
        upsolvedCount: 12,
      },
    });
    expect(insight.source).toBe('algorithmic');
    expect(insight.summary).toContain('1685');
    expect(insight.actionItems.length).toBeGreaterThanOrEqual(2);
  });
});

it('freezes a 30 minute sprint across repeated pauses and caps the end exactly once',()=>{
  vi.useFakeTimers();
  try {
    let state:Parameters<typeof computeTimerSnapshot>[0]={status:'active',startedAtMs:Date.now(),targetDurationSec:1800,totalPausedMs:0,pausedAtMs:null,endedAtMs:null};
    vi.advanceTimersByTime(10000);
    for(let i=0;i<4;i++){
      state=pauseSessionTimer(pauseSessionTimer(state));
      vi.advanceTimersByTime(20000);
      expect(computeTimerSnapshot(state).remainingSec).toBe(1790-i);
      state=resumeSessionTimer(resumeSessionTimer(state));
      vi.advanceTimersByTime(1000);
    }
    vi.advanceTimersByTime(1786000);
    expect(computeTimerSnapshot(state)).toMatchObject({isExpired:true,remainingSec:0});
    const end=endSessionTimer(state);
    expect(endSessionTimer(end)).toBe(end);
    expect(computeTimerSnapshot(end).elapsedSec).toBe(1800);
  } finally {vi.useRealTimers()}
});
