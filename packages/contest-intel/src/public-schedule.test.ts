import { describe, expect, it, vi } from 'vitest';
import { CONTEST_WINDOW_MS, getContestTiming, makePublicSchedule, resolvePublicContestWindow } from './public-schedule.js';
import type { ContestMetaRecord } from './types.js';

const start = Date.parse('2026-11-28T16:00:00+03:00');
const hour = 3_600_000;
const contest = (id: number, from: number | null, duration = 7_200, phase = 'BEFORE'): ContestMetaRecord => ({
  contestId: id, name: `Round ${id}`, type: 'CF', phase, durationSeconds: duration,
  startTimeSeconds: from === null ? null : from / 1000, updatedAt: new Date(start).toISOString(),
});

describe('public contest window', () => {
  it('uses inclusive UTC boundaries and schedules entry, start, end, and exit', () => {
    const schedule = makePublicSchedule([contest(1, start)], start - 5 * hour);
    const enter = start - CONTEST_WINDOW_MS;
    const exit = start + 2 * hour + CONTEST_WINDOW_MS;
    expect(resolvePublicContestWindow(schedule, enter - 1)).toMatchObject({ contest: null, nextChangeMs: enter });
    expect(resolvePublicContestWindow(schedule, enter)).toMatchObject({ contest: { id: 1 }, nextChangeMs: start });
    expect(resolvePublicContestWindow(schedule, Date.parse('2026-11-28T13:00:00Z')).liveContestIds.has(1)).toBe(true);
    expect(resolvePublicContestWindow(schedule, exit).contest?.id).toBe(1);
    expect(resolvePublicContestWindow(schedule, exit + 1).contest).toBeNull();
  });

  it('keeps an overlap active through the second window and protects all simultaneous contests', () => {
    const schedule = makePublicSchedule([contest(12, start + hour), contest(11, start)], start);
    expect([...resolvePublicContestWindow(schedule, start + hour + 1).liveContestIds]).toEqual([11, 12]);
    expect(resolvePublicContestWindow(schedule, start + 2 * hour + CONTEST_WINDOW_MS + 1).contest?.id).toBe(12);
  });

  it('uses a replacement schedule for corrections and never invents missing timing', () => {
    const snapshot = makePublicSchedule([contest(9, start), contest(10, null), contest(11, start, 0)], start);
    expect(snapshot.contests.map(({ id }) => id)).toEqual([9]);
    expect(resolvePublicContestWindow(makePublicSchedule([], start + 1), start).contest).toBeNull();
    const rescheduled = makePublicSchedule([contest(9, start + 30 * hour)], start + 1);
    expect(resolvePublicContestWindow(rescheduled, start).contest).toBeNull();
    const systemTest = makePublicSchedule([contest(9, start, 7_200, 'SYSTEM_TEST')], start).contests[0]!;
    expect(getContestTiming(systemTest, start + hour)).toBe('after');
  });
});

it('crosses both saved boundaries offline and recomputes after a clock jump',()=>{
  vi.useFakeTimers();
  try {
    vi.setSystemTime(start-1000);
    const saved=resolvePublicContestWindow(makePublicSchedule([contest(2,start)],start-5000),Date.now()).contest!;
    expect(getContestTiming(saved,Date.now())).toBe('upcoming');
    vi.advanceTimersByTime(1000);
    expect(getContestTiming(saved,Date.now())).toBe('live');
    vi.advanceTimersByTime(2*hour);
    expect(getContestTiming(saved,Date.now())).toBe('after');
    vi.setSystemTime(start+1);
    expect(getContestTiming(saved,Date.now())).toBe('live');
  } finally {vi.useRealTimers()}
});
