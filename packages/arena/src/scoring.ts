import type { CfSubmissionRecord } from '@anodos/shared';

export interface ArenaChallengeProblemSpec {
  problemKey: string;
  basePoints: number;
}

export interface ArenaParticipantSpec {
  userId: string;
  handle: string;
}

export interface VerifiedProblemSolve {
  userId: string;
  problemKey: string;
  cfSubmissionId: number;
  acceptedAt: number;
  wrongAttempts: number;
  pointsAwarded: number;
  solveOffsetSeconds: number;
}

export interface ParticipantMatchStanding {
  userId: string;
  handle: string;
  score: number;
  solvedCount: number;
  penaltySeconds: number;
  solves: VerifiedProblemSolve[];
}

export interface MatchVerificationOutput {
  standings: ParticipantMatchStanding[];
  verifiedSolves: VerifiedProblemSolve[];
  shouldFinalize: boolean;
  winnerUserId: string | null;
  isDraw: boolean;
}

export const ARENA_FAIRNESS_DISCLAIMER =
  'Results are verified solely from official Codeforces accepted submissions created strictly inside the server-authoritative match window. Verification confirms Codeforces acceptance timing, not independent authorship.';

/**
 * Pure, deterministic, server-authoritative 1v1 Arena match evaluator.
 * Security & Fairness Rules:
 * - Only accepts Codeforces submissions with `verdict === 'OK'`.
 * - Rejects pre-match old solves (`creationTimeSeconds < startedAt`).
 * - Rejects post-deadline solves (`creationTimeSeconds > endsAt`).
 * - Ignores problems outside `problems`.
 * - Wrong attempts submitted within `[startedAt, firstAcceptedAt)` apply a 15-pt deduction
 *   (excluding COMPILATION_ERROR per standard competitive programming conventions).
 * - Tie-break order: Higher Score -> Higher Solved Count -> Lower Total Penalty Seconds -> Draw.
 */
export function evaluateArenaMatch(input: {
  startedAt: number;
  endsAt: number;
  nowSec: number;
  problems: ArenaChallengeProblemSpec[];
  participants: ArenaParticipantSpec[];
  submissionsByUserId: Record<string, CfSubmissionRecord[]>;
}): MatchVerificationOutput {
  const allowedMap = new Map(input.problems.map((p) => [p.problemKey, p]));
  const matchDurationSec = Math.max(60, input.endsAt - input.startedAt);
  const allSolves: VerifiedProblemSolve[] = [];
  const standings: ParticipantMatchStanding[] = [];

  for (const participant of input.participants) {
    const subs = [...(input.submissionsByUserId[participant.userId] ?? [])]
      .filter(
        (s) =>
          allowedMap.has(s.problemKey) &&
          s.creationTimeSeconds >= input.startedAt &&
          s.creationTimeSeconds <= input.endsAt,
      )
      .sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.cfSubmissionId - b.cfSubmissionId);

    const wrongCounts = new Map<string, number>();
    const solvedMap = new Map<string, VerifiedProblemSolve>();

    for (const sub of subs) {
      if (solvedMap.has(sub.problemKey)) continue;

      if (sub.verdict === 'OK') {
        const spec = allowedMap.get(sub.problemKey)!;
        const wrongAttempts = wrongCounts.get(sub.problemKey) ?? 0;
        const solveOffsetSeconds = Math.max(0, sub.creationTimeSeconds - input.startedAt);
        const speedRatio = Math.max(0, 1 - solveOffsetSeconds / matchDurationSec);
        const speedBonus = Math.round(spec.basePoints * 0.3 * speedRatio);
        const wrongPenalty = wrongAttempts * 15;
        const floorPoints = Math.round(spec.basePoints * 0.4);
        const pointsAwarded = Math.max(floorPoints, spec.basePoints + speedBonus - wrongPenalty);

        const solve: VerifiedProblemSolve = {
          userId: participant.userId,
          problemKey: sub.problemKey,
          cfSubmissionId: sub.cfSubmissionId,
          acceptedAt: sub.creationTimeSeconds,
          wrongAttempts,
          pointsAwarded,
          solveOffsetSeconds,
        };
        solvedMap.set(sub.problemKey, solve);
        allSolves.push(solve);
      } else if (sub.verdict !== 'COMPILATION_ERROR' && sub.verdict !== 'TESTING') {
        wrongCounts.set(sub.problemKey, (wrongCounts.get(sub.problemKey) ?? 0) + 1);
      }
    }

    const userSolves = [...solvedMap.values()];
    const score = userSolves.reduce((sum, s) => sum + s.pointsAwarded, 0);
    const penaltySeconds = userSolves.reduce(
      (sum, s) => sum + s.solveOffsetSeconds + s.wrongAttempts * 300,
      0,
    );

    standings.push({
      userId: participant.userId,
      handle: participant.handle,
      score,
      solvedCount: userSolves.length,
      penaltySeconds,
      solves: userSolves,
    });
  }

  // Sort standings: highest score -> highest solvedCount -> lowest penaltySeconds
  standings.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.solvedCount !== a.solvedCount) return b.solvedCount - a.solvedCount;
    return a.penaltySeconds - b.penaltySeconds;
  });

  const allSolvedEverything =
    input.problems.length > 0 &&
    standings.length > 0 &&
    standings.every((s) => s.solvedCount >= input.problems.length);
  const shouldFinalize = input.nowSec >= input.endsAt || allSolvedEverything;

  let winnerUserId: string | null = null;
  let isDraw = false;

  if (standings.length >= 2) {
    const first = standings[0]!;
    const second = standings[1]!;
    const tied =
      first.score === second.score &&
      first.solvedCount === second.solvedCount &&
      first.penaltySeconds === second.penaltySeconds;
    if (tied) {
      isDraw = true;
      winnerUserId = null;
    } else {
      isDraw = false;
      winnerUserId = first.userId;
    }
  } else if (standings.length === 1) {
    winnerUserId = standings[0]!.userId;
  }

  return {
    standings,
    verifiedSolves: allSolves,
    shouldFinalize,
    winnerUserId: shouldFinalize ? winnerUserId : null,
    isDraw: shouldFinalize ? isDraw : false,
  };
}
