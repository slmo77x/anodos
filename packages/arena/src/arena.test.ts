import { describe, expect, it } from 'vitest';
import type { CatalogProblem, CfSubmissionRecord } from '@anodos/shared';
import { evaluateArenaMatch, selectChallengeProblems } from './index.js';

const catalog: CatalogProblem[] = [
  { problemKey: '2000-A', contestId: 2000, problemIndex: 'A', name: 'A', rating: 1200, tags: ['greedy'], solvedCount: 9000 },
  { problemKey: '2000-B', contestId: 2000, problemIndex: 'B', name: 'B', rating: 1300, tags: ['dp'], solvedCount: 8000 },
  { problemKey: '2000-C', contestId: 2000, problemIndex: 'C', name: 'C', rating: 1400, tags: ['graphs'], solvedCount: 7000 },
  { problemKey: '2000-D', contestId: 2000, problemIndex: 'D', name: 'D', rating: 1500, tags: ['dp'], solvedCount: 6000 },
  { problemKey: '2000-E', contestId: 2000, problemIndex: 'E', name: 'E', rating: 1600, tags: ['trees'], solvedCount: 5000 },
];

function makeSub(id: number, key: string, verdict: string, creationTimeSeconds: number): CfSubmissionRecord {
  const [cid, idx] = key.split('-');
  return {
    cfSubmissionId: id,
    contestId: Number(cid),
    problemIndex: idx ?? 'A',
    problemKey: key,
    problemName: key,
    problemRating: 1400,
    tags: [],
    verdict,
    programmingLanguage: 'C++20',
    creationTimeSeconds,
    participantType: 'PRACTICE',
  };
}

describe('@anodos/arena — Fair Selection, Deadline & Old-Solve Rejection, Scoring & Draws', () => {
  it('excludes problems already solved by either participant and orders by ascending difficulty', () => {
    const selected = selectChallengeProblems({
      catalog,
      excludedProblemKeys: new Set(['2000-A', '2000-C']),
      difficultyMin: 1200,
      difficultyMax: 1600,
      count: 3,
      seed: 42,
    });
    expect(selected.map((s) => s.problemKey)).toEqual(['2000-B', '2000-D', '2000-E']);
  });

  it('rejects pre-match old solves and post-deadline solves, applies WA penalty, ignores CE, and picks fair winner', () => {
    const startedAt = 1_760_000_000;
    const endsAt = startedAt + 3600; // 60 minutes

    const result = evaluateArenaMatch({
      startedAt,
      endsAt,
      nowSec: endsAt + 10,
      problems: [
        { problemKey: '2000-B', basePoints: 200 },
        { problemKey: '2000-D', basePoints: 240 },
      ],
      participants: [
        { userId: 'u1', handle: 'alex_cp' },
        { userId: 'u2', handle: 'maya_dev' },
      ],
      submissionsByUserId: {
        u1: [
          // Pre-match old solve MUST BE IGNORED
          makeSub(1, '2000-B', 'OK', startedAt - 600),
          // Post-deadline solve MUST BE IGNORED
          makeSub(2, '2000-D', 'OK', endsAt + 5),
        ],
        u2: [
          // CE ignored, 1 WA deducted (-15 pts), then valid OK inside window!
          makeSub(3, '2000-B', 'COMPILATION_ERROR', startedAt + 100),
          makeSub(4, '2000-B', 'WRONG_ANSWER', startedAt + 200),
          makeSub(5, '2000-B', 'OK', startedAt + 600),
        ],
      },
    });

    expect(result.shouldFinalize).toBe(true);
    expect(result.winnerUserId).toBe('u2');
    expect(result.isDraw).toBe(false);

    const u1 = result.standings.find((s) => s.userId === 'u1')!;
    const u2 = result.standings.find((s) => s.userId === 'u2')!;
    expect(u1.solvedCount).toBe(0);
    expect(u1.score).toBe(0);
    expect(u2.solvedCount).toBe(1);
    expect(u2.solves[0]?.wrongAttempts).toBe(1);
    expect(u2.score).toBeGreaterThan(200);
  });

  it('detects exact draws cleanly and recalculates when delayed Codeforces data arrives', () => {
    const startedAt = 1_760_000_000;
    const endsAt = startedAt + 3600;

    // Identical solve offset and zero WAs -> exact draw
    const drawRes = evaluateArenaMatch({
      startedAt,
      endsAt,
      nowSec: endsAt + 5,
      problems: [{ problemKey: '2000-B', basePoints: 200 }],
      participants: [
        { userId: 'u1', handle: 'alex_cp' },
        { userId: 'u2', handle: 'maya_dev' },
      ],
      submissionsByUserId: {
        u1: [makeSub(10, '2000-B', 'OK', startedAt + 500)],
        u2: [makeSub(11, '2000-B', 'OK', startedAt + 500)],
      },
    });
    expect(drawRes.isDraw).toBe(true);
    expect(drawRes.winnerUserId).toBeNull();

    // Late-arriving submission created BEFORE endsAt updates winner deterministically
    const lateRecalc = evaluateArenaMatch({
      startedAt,
      endsAt,
      nowSec: endsAt + 400,
      problems: [
        { problemKey: '2000-B', basePoints: 200 },
        { problemKey: '2000-D', basePoints: 240 },
      ],
      participants: [
        { userId: 'u1', handle: 'alex_cp' },
        { userId: 'u2', handle: 'maya_dev' },
      ],
      submissionsByUserId: {
        u1: [
          makeSub(10, '2000-B', 'OK', startedAt + 500),
          makeSub(12, '2000-D', 'OK', endsAt - 10), // valid solve right before deadline!
        ],
        u2: [makeSub(11, '2000-B', 'OK', startedAt + 500)],
      },
    });
    expect(lateRecalc.isDraw).toBe(false);
    expect(lateRecalc.winnerUserId).toBe('u1');
  });
});
