import { describe, expect, it } from 'vitest';
import { permissionAction, clockOnDay, DAY, DEFAULT_ALERTS, FIRST_INSTALL_ALERTS, HOUR, planCoachAlerts, type AlertInput } from './coach-alert-rules';

const noon = Date.parse('2025-03-09T12:00:00Z');
const plan = (overrides: Partial<AlertInput>) => planCoachAlerts({
  now:noon,zone:'UTC',prefs:{ ...DEFAULT_ALERTS,enabled:true,quiet:false },lastOpen:noon,
  freshThrough:noon+2*DAY,currentStreak:0,solvedToday:false,solvedWeek:0,
  upcoming:[],contestsFresh:true,newContestIds:new Set(),events:[],...overrides,
});

it('handles grants and permanent denial without a repeated permission request',()=>{
  expect(permissionAction(true,true)).toBe('enabled');
  expect(permissionAction(true,false)).toBe('enabled');
  expect(permissionAction(false,true)).toBe('request');
  expect(permissionAction(false,false)).toBe('settings');
});
it('reschedules the same streak reminder by local time after switching zones',()=>{
  const prefs={...DEFAULT_ALERTS,enabled:true,streak:true};
  const input={prefs,currentStreak:4,solvedToday:false,freshThrough:noon+DAY};
  const before=plan({...input,zone:'UTC'}).find(x=>x.kind==='streak')!;
  const after=plan({...input,zone:'Asia/Damascus'}).find(x=>x.kind==='streak')!;
  expect(after.at).toBe(before.at-3*HOUR);
  expect(after.key).toBe(before.key);
});

describe('local coach alerts', () => {
  it('enables all categories for a fresh installation and preserves the existing fallback', () => {
    expect(Object.values(FIRST_INSTALL_ALERTS).filter(value => typeof value === 'boolean').every(Boolean)).toBe(true);
    expect(DEFAULT_ALERTS).toMatchObject({ enabled:false, streak:false, weekly:false, quiet:true, privateDetails:true });
  });

  it('does not schedule without explicit preference or with stale solve evidence', () => {
    expect(plan({ prefs:DEFAULT_ALERTS })).toEqual([]);
    expect(plan({ lastSolve:noon-3*DAY,freshThrough:noon }).map(x => x.kind)).toEqual(['absence']);
  });

  it('merges day 30 and resumes on day 33 without replaying old multiples', () => {
    for (const elapsed of [3,6,9,12,30,33]) {
      const alerts=plan({lastSolve:noon-elapsed*DAY});
      expect(alerts.filter(x=>x.kind==='training'||x.kind==='month').map(x=>x.kind)).toEqual([elapsed===30?'month':'training']);
    }
  });

  it('avoids a contest alert during quiet hours if the event would already begin', () => {
    const upcoming = [{id:15,name:'Round',startMs:noon+2*HOUR}];
    const prefs = { ...DEFAULT_ALERTS,enabled:true,quiet:true,quietStart:'12:00',quietEnd:'17:00' };
    expect(plan({ upcoming, prefs, newContestIds:new Set([15]) }).some(x=>x.key.includes(':15'))).toBe(false);
    const result=plan({ upcoming,newContestIds:new Set([15]) });
    expect(result.find(x=>x.kind==='contest')?.at).toBe(noon+HOUR);
    expect(result.find(x=>x.kind==='announcement')?.path).toBe('/contest/15');
  });

  it('clears solve-inactivity reminders after a new solve, and separates announcements from reminders', () => {
    const staleSolve = noon - 30*DAY;
    expect(plan({ lastSolve:staleSolve }).find(x=>x.kind==='month')?.key).toBe('month:'+staleSolve);
    expect(plan({ lastSolve:noon }).filter(x=>x.kind==='month' || x.kind==='training')).toEqual([]);
    const late = [{id:9,name:'Already too close',startMs:noon+HOUR/2}];
    expect(plan({upcoming:late,newContestIds:new Set([9])}).filter(x=>x.path==='/contest/9').map(x=>x.kind)).toEqual(['announcement']);
    expect(plan({upcoming:late,newContestIds:new Set([9]),contestsFresh:false}).some(x=>x.path==='/contest/9')).toBe(false);
  });

  it('moves across local quiet hours and skips nonexistent wall times', () => {
    expect(clockOnDay('2025-03-09','02:30','America/New_York')).toBeNaN();
    expect(clockOnDay('2025-03-09','07:00','America/New_York')).toBe(noon-HOUR);
    const prefs={...DEFAULT_ALERTS,enabled:true};
    const lastOpen=Date.parse('2025-03-08T23:30:00Z');
    expect(plan({lastOpen,prefs}).find(x=>x.kind==='absence')?.at).toBe(Date.parse('2025-03-10T07:00:00Z'));
  });
});

import {ALERT_MESSAGES, composeCoachAlert} from './coach-alert-messages';

it('does not publish stale same-day reminders or duplicate event keys',()=>{
  const item={kind:'achievement' as const,key:'award:4',path:'/achievements',at:noon+6000,until:noon+HOUR,detail:'Award'};
  const result=plan({lastOpen:noon-DAY,solvedToday:true,currentStreak:3,events:[item,item]});
  expect(result.map(x=>x.kind)).toEqual(['achievement']);
});
it('gives every alert a localized title, next step and privacy-safe body',()=>{
  for(const kind of Object.keys(ALERT_MESSAGES) as (keyof typeof ALERT_MESSAGES)[]){
    const item={kind,key:'id',at:noon,until:noon+HOUR,path:'/train',detail:'private-marker'};
    for(const locale of ['en','ar'] as const){
      const hidden=composeCoachAlert(item,locale,true,1);
      expect(hidden.title).not.toBe('ANODOS');
      expect(hidden.body.length).toBeGreaterThan(15);
      expect(hidden.body).not.toContain('private-marker');
      expect(composeCoachAlert(item,locale,false,1).body).toContain('private-marker');
    }
  }
});
it('keeps the local contest time and destination across quiet-hour deferral',()=>{
  const result=plan({zone:'Asia/Damascus',locale:'en',prefs:{...DEFAULT_ALERTS,enabled:true,quietStart:'15:00',quietEnd:'16:20'},
    upcoming:[{id:72,name:'Round 72',startMs:noon+2*HOUR}]});
  const contest=result.find(x=>x.kind==='contest')!;
  expect(contest.path).toBe('/contest/72');
  expect(contest.at).toBe(noon+80*60000);
  expect(contest.detail).toMatch(/Round 72.*(5:00|17:00)/);
});
