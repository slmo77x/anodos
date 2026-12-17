import {describe,it,expect} from 'vitest';
import {rankProgress,getRankByRating,msToLocalDate,getWeekStartMonday,normalizeTimezone} from './index.js';

describe('Rank and local calendar boundaries',()=>{
  it('distinguishes official progress, personal goals, unrated and top rank',()=>{
    expect(rankProgress(1217)).toMatchObject({remaining:183,next:{label:'Specialist',minRating:1400}});
    for(const n of [null,0,NaN,Infinity,4000,4123]) expect(rankProgress(n)).toBeNull();
    for(const threshold of [1200,1400,1600,1900,2100,2300,2400,2600,3000,4000]){
      const progress=rankProgress(threshold-1)!;
      expect(progress.remaining).toBe(1);
      expect(progress.next).toEqual(getRankByRating(threshold));
      expect(progress.fraction).toBeLessThan(1);
      expect(rankProgress(threshold)?.fraction ?? 0).toBe(0);
    }
  });
  it('rolls into Monday in Damascus before UTC',()=>{
    const at=Date.parse('2026-12-13T21:00:00Z');
    expect(msToLocalDate(at-1,'Asia/Damascus')).toBe('2026-12-13');
    expect(getWeekStartMonday(msToLocalDate(at,'Asia/Damascus'))).toBe('2026-12-14');
    expect(getWeekStartMonday(msToLocalDate(at,'UTC'))).toBe('2026-12-07');
    expect(normalizeTimezone('device')).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
