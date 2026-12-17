import { describe, expect, it } from 'vitest';
import type { CfRatingChangeRecord, CfSubmissionRecord, SolvedProblemRecord } from '@anodos/shared';
import { evaluateLivingAchievements, LIVING_ACHIEVEMENTS } from './living-achievements.js';

const midnight = Date.parse('2025-03-09T00:00:00Z') / 1000;
const day = 86400;
function solved(id: number, time: number, rating = 1600, tags = ['dp']): SolvedProblemRecord {
  return { problemKey: '1-'+id, contestId: 1, problemIndex: String(id), problemName: 'Task',
    problemRating: rating, tags, firstAcceptedAt: time, firstSubmissionId: id, attemptsBeforeAc: 0, totalAttempts: 1, isUpsolve: false };
}
function submission(id: number, key = id, verdict = 'OK', type = 'PRACTICE', contestId = 1): CfSubmissionRecord {
  return { cfSubmissionId: id, problemKey: '1-'+key, problemIndex: String(key), problemName: 'Task',
    contestId, problemRating: null, tags: [], creationTimeSeconds: midnight+id,
    verdict, programmingLanguage: 'C++', participantType: type };
}
function rating(id: number, gain: number): CfRatingChangeRecord {
  return { contestId: id, contestName: 'Round', rank: 1, ratingUpdateTimeSeconds: midnight+id,
    oldRating: 1500, newRating: 1500+gain };
}
const get = (input: Partial<Parameters<typeof evaluateLivingAchievements>[0]>) =>
  Object.fromEntries(evaluateLivingAchievements({ solved: [], submissions: [], ratings: [], completeHistory: true, ...input })
    .map(item => [item.code,item]));

describe('Living Spectrum achievements', () => {
  it('has 57 unique awards including 37 actual topics', () => {
    expect(new Set(LIVING_ACHIEVEMENTS.map(([code]) => code)).size).toBe(57);
    expect(LIVING_ACHIEVEMENTS.filter(([,category]) => category === 'topics')).toHaveLength(37);
  });

  it('counts unique historical UTC days across midnight and a DST change', () => {
    const samples = Array.from({ length: 70 }, (_,i) => solved(i,midnight+(i-1)*day+86399));
    const awards = get({ solved: [...samples, solved(2,midnight+160*day), solved(100,midnight+160*day)] });
    expect(awards.streak_70?.unlocked).toBe(true);
    expect(awards.streak_70?.earnedAt).toBe('2025-05-16T23:59:59.000Z');
    expect(awards.streak_700?.unlocked).toBe(false);
    expect(awards.solved_100?.progressValue).toBe(71);
  });

  it('counts each topic once per task and requires exactly 3000 for the new difficulty award', () => {
    const samples = Array.from({ length: 99 }, (_,i) => solved(i,midnight+i,3100,['dp','DP','graphs']));
    const incomplete = get({ solved: samples });
    expect(incomplete.topic_100_11?.progressValue).toBe(99);
    expect(incomplete.exceptional_day_25?.earnedAt).toBe('2025-03-09T00:00:24.000Z');
    expect(incomplete.diff_3000?.unlocked).toBe(false);
    const finished = get({ solved: [...samples,solved(100,midnight-1,3000,['dp'])] });
    expect(finished.topic_100_11?.unlocked).toBe(true);
    expect(finished.topic_100_19?.unlocked).toBe(false);
    expect(finished.diff_3000?.unlocked).toBe(true);
  });

  it('does not award first-attempt or flawless records from partial history or duplicate solutions', () => {
    const attempts = Array.from({ length:100 }, (_,i) => submission(i+2));
    const complete = get({ submissions: [submission(1,2,'WRONG_ANSWER'),...attempts,submission(102,3)] });
    expect(complete.first_strike_100?.progressValue).toBe(99);
    expect(complete.flawless_30?.unlocked).toBe(true);
    const partial = get({ submissions: attempts, completeHistory:false });
    expect(partial.first_strike_100?.progressValue).toBe(0);
    expect(partial.flawless_30?.progressValue).toBe(0);
    const interrupted = get({ submissions:[...attempts.slice(0,29),submission(31,31,'TESTING'),submission(32)] });
    expect(interrupted.flawless_30?.progressValue).toBe(29);
  });

  it('counts verified contest IDs once and disregards placement rating gains', () => {
    const ratings = [rating(1,320),rating(2,400),rating(3,250),rating(4,199)];
    const submissions = [submission(1,1,'OK','CONTESTANT',4),submission(2,2,'OK','VIRTUAL',5),submission(3,3,'WRONG_ANSWER','CONTESTANT',6)];
    const current = get({ ratings, submissions });
    expect(current.contest_10?.progressValue).toBe(5);
    expect(current.great_leap_200?.unlocked).toBe(false);
    expect(get({ ratings:[...ratings,rating(7,200)],submissions }).great_leap_200?.unlocked).toBe(true);
  });
});
