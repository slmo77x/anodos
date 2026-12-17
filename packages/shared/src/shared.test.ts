import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  buildCodeforcesProblemUrl,
  buildProblemKey,
  diffCalendarDays,
  getDifficultyBucket,
  getRankByRating,
  getWeekStartMonday,
  isValidTimezone,
  parseProblemKey,
  unixSecondsToLocalDate,
} from './index.js';

describe('@anodos/shared problem identity & URLs', () => {
  it('builds stable canonical keys for contest, gym, and problemset problems', () => {
    expect(buildProblemKey({ contestId: 1900, index: 'c', name: 'Ignored Title' })).toBe('1900-C');
    expect(buildProblemKey({ contestId: 102951, index: 'A' })).toBe('102951-A');
    expect(buildProblemKey({ problemsetName: 'acmsguru', index: '100' })).toBe('ps:acmsguru-100');
  });

  it('parses canonical keys and distinguishes gym contests', () => {
    expect(parseProblemKey('1900-C')).toEqual({
      contestId: 1900,
      problemsetName: null,
      index: 'C',
      isGym: false,
    });
    expect(parseProblemKey('102951-B').isGym).toBe(true);
  });

  it('constructs official Codeforces URLs', () => {
    expect(buildCodeforcesProblemUrl({ contestId: 1900, index: 'C' })).toBe(
      'https://codeforces.com/problemset/problem/1900/C',
    );
    expect(buildCodeforcesProblemUrl({ contestId: 102951, index: 'A' })).toBe(
      'https://codeforces.com/gym/102951/problem/A',
    );
  });

  it('buckets difficulty ratings safely and handles unrated problems', () => {
    expect(getDifficultyBucket(1450)).toBe(1400);
    expect(getDifficultyBucket(800)).toBe(800);
    expect(getDifficultyBucket(null)).toBeNull();
    expect(getDifficultyBucket(undefined)).toBeNull();
  });
});

describe('@anodos/shared ranks & timezone calendar math', () => {
  it('maps ratings to official Codeforces rank metadata', () => {
    expect(getRankByRating(null).key).toBe('unrated');
    expect(getRankByRating(950).key).toBe('newbie');
    expect(getRankByRating(1600).key).toBe('expert');
    expect(getRankByRating(3408).key).toBe('legendary grandmaster');
  });

  it('converts timestamps accurately across distinct IANA timezones', () => {
    // 2026-03-15T22:30:00Z -> still March 15 in UTC and America/New_York, already March 16 in Asia/Riyadh (+3) and Asia/Tokyo (+9)
    const ts = Math.floor(Date.UTC(2026, 2, 15, 22, 30, 0) / 1000);
    expect(unixSecondsToLocalDate(ts, 'UTC')).toBe('2026-03-15');
    expect(unixSecondsToLocalDate(ts, 'America/New_York')).toBe('2026-03-15');
    expect(unixSecondsToLocalDate(ts, 'Asia/Riyadh')).toBe('2026-03-16');
    expect(unixSecondsToLocalDate(ts, 'Asia/Tokyo')).toBe('2026-03-16');
  });

  it('validates timezones and computes calendar diffs and ISO weeks', () => {
    expect(isValidTimezone('Asia/Riyadh')).toBe(true);
    expect(isValidTimezone('Invalid/Mars')).toBe(false);
    expect(addCalendarDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(diffCalendarDays('2026-03-01', '2026-03-10')).toBe(9);
    // 2026-03-15 is a Sunday -> Monday of that week is 2026-03-09
    expect(getWeekStartMonday('2026-03-15')).toBe('2026-03-09');
  });
});
