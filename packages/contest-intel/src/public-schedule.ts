import type { ContestMetaRecord } from './types.js';

export const CONTEST_WINDOW_MS = 12 * 60 * 60_000;
export const PUBLIC_SCHEDULE_TTL_MS = 60 * 60_000;

export interface PublicContest {
  id: number;
  name: string;
  startMs: number;
  endMs: number;
  phase: string;
}

export interface PublicContestSchedule {
  fetchedAtMs: number;
  contests: PublicContest[];
}

const phases = new Set(['BEFORE', 'CODING', 'PENDING_SYSTEM_TEST', 'SYSTEM_TEST', 'FINISHED']);

export function makePublicSchedule(contests: readonly ContestMetaRecord[], fetchedAtMs: number): PublicContestSchedule {
  const valid = new Map<number, PublicContest>();
  for (const contest of contests) {
    const { contestId: id, phase, name, startTimeSeconds, durationSeconds } = contest;
    if (!Number.isSafeInteger(id) || id <= 0 || !name?.trim() || !phases.has(phase) ||
        !Number.isSafeInteger(startTimeSeconds) || startTimeSeconds === null || startTimeSeconds <= 0 ||
        !Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) continue;
    const startMs = startTimeSeconds * 1_000;
    const endMs = startMs + durationSeconds * 1_000;
    if (!Number.isSafeInteger(endMs) || endMs < fetchedAtMs - CONTEST_WINDOW_MS) continue;
    valid.set(id, { id, phase, name: name.trim(), startMs, endMs });
  }
  return { fetchedAtMs, contests: [...valid.values()].sort((a, b) => a.startMs - b.startMs || a.id - b.id) };
}

export type ContestTiming = 'upcoming' | 'live' | 'after';

export function getContestTiming(contest: PublicContest, nowMs: number): ContestTiming {
  if (contest.phase === 'FINISHED' || contest.phase === 'SYSTEM_TEST' || contest.phase === 'PENDING_SYSTEM_TEST') {
    return 'after';
  }
  if (nowMs < contest.startMs) return 'upcoming';
  return nowMs < contest.endMs ? 'live' : 'after';
}

export function resolvePublicContestWindow(schedule: PublicContestSchedule | null, nowMs: number) {
  let nextChangeMs: number | null = null;
  let live: PublicContest | undefined;
  let upcoming: PublicContest | undefined;
  let ended: PublicContest | undefined;
  const liveContestIds = new Set<number>();
  for (const contest of schedule?.contests ?? []) {
    const opens = contest.startMs - CONTEST_WINDOW_MS;
    const closes = contest.endMs + CONTEST_WINDOW_MS;
    for (const boundary of [opens, contest.startMs, contest.endMs, closes + 1]) {
      if (boundary > nowMs && (nextChangeMs === null || boundary < nextChangeMs)) nextChangeMs = boundary;
    }
    if (nowMs < opens || nowMs > closes) continue;
    const timing = getContestTiming(contest, nowMs);
    if (timing === 'live') {
      liveContestIds.add(contest.id);
      live ??= contest;
    } else if (timing === 'upcoming') {
      upcoming ??= contest;
    } else if (!ended || contest.endMs > ended.endMs) {
      ended = contest;
    }
  }
  return { contest: live ?? upcoming ?? ended ?? null, liveContestIds, nextChangeMs };
}
