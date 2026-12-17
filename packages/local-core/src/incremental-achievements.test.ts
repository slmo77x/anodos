import { describe, expect, it } from 'vitest';
import { deriveSolvedProblems } from '@anodos/codeforces';
import { evaluateLivingAchievements } from '@anodos/analytics';
import type { CfSubmissionRecord } from '@anodos/shared';
import { createTestSqliteExecutor } from './local-core.test.js';
import { AnodosLocalRepository, type SqlParam } from './index.js';

const DAY = 86_400;
const start = Date.UTC(2023,0,1) / 1000;
function submission(id: number, issue = id, time = start + Math.floor((issue-1)/5)*DAY + (issue-1)%5): CfSubmissionRecord {
  return { cfSubmissionId:id, contestId:Math.ceil(issue/6), problemIndex:'A', problemKey:'qa-'+issue,
    problemName:'Fixture', problemRating: issue === 3999 ? 3000 : 1500,
    tags:issue % 2 ? ['dp','graphs'] : ['math'], verdict:'OK', programmingLanguage:'C++',
    creationTimeSeconds:time, participantType:'CONTESTANT' };
}

describe('incremental achievement checkpoints', () => {
  it('crosses 4,000 solves with one history row; reloads, deduplicates, and repairs a changed prefix', async () => {
    const {sql,close} = createTestSqliteExecutor();
    const readAll = sql.all.bind(sql);
    let rawRows = 0;
    sql.all = async function<T>(query: string, params?: SqlParam[]) {
      const rows = await readAll<T>(query, params);
      if (/SELECT (?:next\.\*|\*)[\s\S]*FROM cf_submissions/i.test(query)) rawRows += rows.length;
      return rows;
    };
    try {
      const who='qa_large';
      const repo=new AnodosLocalRepository(sql);
      const items=Array.from({length:3999},(_,i)=>submission(i+1));
      await repo.upsertSubmissions(who,items);
      await repo.saveSyncState(who,{backfillComplete:true,lastSource:'direct'});
      const initialAt=performance.now();
      await repo.refreshAchievements(who);
      const initialMs=performance.now()-initialAt;
      expect(rawRows).toBe(3999);
      expect((await repo.getAchievements(who)).items.find(x=>x.code==='solved_4000')).toMatchObject({progressValue:3999,unlocked:false});
      rawRows=0;
      const next=submission(4000);
      await repo.upsertSubmissions(who,[next,next]);
      const incrementalAt=performance.now();
      await repo.refreshAchievements(who,next.creationTimeSeconds*1000);
      const deltaMs=performance.now()-incrementalAt;
      expect(rawRows).toBe(1);
      const reopened=new AnodosLocalRepository(sql);
      const screenAt=performance.now();
      const actual=await reopened.getAchievements(who);
      const screenMs=performance.now()-screenAt;
      const expected=evaluateLivingAchievements({solved:deriveSolvedProblems([...items,next]),ratings:[],submissions:[...items,next],completeHistory:true});
      for(const item of actual.items){
        const ev=expected.find(value=>value.code===item.code)!;
        expect([item.progressValue,item.unlocked,item.unlockedAt]).toEqual([ev.progressValue,ev.unlocked,ev.earnedAt]);
      }
      expect(actual.items.find(x=>x.code==='streak_700')?.unlocked).toBe(true);
      expect(actual.items.find(x=>x.code==='diff_3000')?.unlocked).toBe(true);
      expect(rawRows).toBe(1);
      expect((await reopened.listLocalNotifications(who)).unreadCount).toBe(1);
      await repo.refreshAchievements(who,next.creationTimeSeconds*1000);
      expect((await reopened.listLocalNotifications(who)).unreadCount).toBe(1);
      console.info(JSON.stringify({initialMs,deltaMs,screenMs,history:4000,deltaRows:rawRows}));

      const amendment={...items[0]!,verdict:'WRONG_ANSWER'};
      await repo.upsertSubmissions(who,[amendment]);
      // A read does not reprocess the history even when a sync has pending corrections.
      await reopened.getAchievements(who);
      expect(rawRows).toBe(1);
      await repo.refreshAchievements(who);
      expect(rawRows).toBe(4001);
      const repaired=await repo.getAchievements(who);
      expect(repaired.items.find(x=>x.code==='solved_4000')).toMatchObject({progressValue:4000,unlocked:true});
      expect(repaired.items.find(x=>x.code==='solved_700')).toMatchObject({progressValue:3999,unlocked:true});
      expect((await sql.get<{progress_json:string}>('SELECT progress_json FROM local_achievement_checkpoints WHERE handle_lower=?',[who]))?.progress_json)
        .toContain('"solved":3999');
    } finally {close();}
  });

  it('deduplicates an 8,000-submission account and shares simultaneous history reads', async () => {
    const {sql,close}=createTestSqliteExecutor();
    const readAll=sql.all.bind(sql);
    let reads=0;
    sql.all=async function<T>(query: string, params?: SqlParam[]) {
      if (/SELECT \* FROM cf_submissions WHERE/.test(query)) reads++;
      return readAll<T>(query,params);
    };
    try {
      const handle='qa_many_attempts';
      const repo=new AnodosLocalRepository(sql);
      const source=Array.from({length:8000},(_,i)=>({
        ...submission(10000+i,Math.floor(i/2)+1,start+i),
        participantType:'PRACTICE',
        verdict:i%2 ? 'OK' : 'WRONG_ANSWER',
      }));
      await repo.upsertSubmissions(handle,source);
      await repo.saveSyncState(handle,{backfillComplete:true,lastSource:'direct'});
      await repo.refreshAchievements(handle);
      const awards=(await repo.getAchievements(handle)).items;
      expect(awards.find(x=>x.code==='solved_4000')?.unlocked).toBe(true);
      expect(awards.find(x=>x.code==='first_strike_100')?.progressValue).toBe(0);
      expect(awards.find(x=>x.code==='flawless_30')?.progressValue).toBe(1);
      expect(reads).toBe(1);
      const [coach,contest]=await Promise.all([repo.getSubmissions(handle),repo.getSubmissions(handle)]);
      expect(coach).toHaveLength(8000);
      expect(contest).toEqual(coach);
      expect(reads).toBe(2);
    } finally {close();}
  });

  it('counts new official contests without grouping older submissions again', async () => {
    const {sql,close}=createTestSqliteExecutor();
    const readAll=sql.all.bind(sql);
    let groups=0;
    sql.all=async function<T>(query: string, params?: SqlParam[]) {
      if (query.includes('GROUP BY contest_id')) groups++;
      return readAll<T>(query,params);
    };
    try {
      const repo=new AnodosLocalRepository(sql);
      const handle='qa_contests';
      await repo.upsertSubmissions(handle,Array.from({length:99},(_,i)=>({
        ...submission(i+1,i+1,start+i),contestId:i+1,
      })));
      await repo.refreshAchievements(handle);
      expect(groups).toBe(1);
      await repo.upsertSubmissions(handle,[
        {...submission(100,100,start+100),contestId:100},
        {...submission(101,101,start+101),contestId:100},
      ]);
      await repo.refreshAchievements(handle);
      expect(groups).toBe(1);
      const medal=(await repo.getAchievements(handle)).items.find(x=>x.code==='contest_100');
      expect(medal).toMatchObject({progressValue:100,unlocked:true,unlockedAt:new Date((start+100)*1000).toISOString()});
    } finally {close();}
  });

  it('applies appended duplicates and late metadata without counting previously solved problems again', async () => {
    const {sql,close}=createTestSqliteExecutor();
    try {
      const repo=new AnodosLocalRepository(sql);
      const who='qa_metadata';
      const first={...submission(21,1,start),problemRating:null,tags:[]};
      const wrong={...submission(22,2,start+1),verdict:'TESTING'};
      await repo.upsertSubmissions(who,[first,wrong]);
      await repo.saveSyncState(who,{backfillComplete:true,lastSource:'direct'});
      await repo.refreshAchievements(who);
      await repo.upsertSubmissions(who,[{...first,cfSubmissionId:23,creationTimeSeconds:start+2,problemRating:3000,tags:['dp']},
        submission(24,2,start+3), submission(25,2,start+4)]);
      await repo.refreshAchievements(who);
      const result=(await repo.getAchievements(who)).items;
      expect(result.find(x=>x.code==='diff_3000')?.unlocked).toBe(true);
      expect(result.find(x=>x.code==='solved_10')?.progressValue).toBe(2);
      expect(result.find(x=>x.code==='first_strike_100')?.progressValue).toBe(1);
      expect(result.find(x=>x.code==='topic_100_11')?.progressValue).toBe(1);
      await repo.upsertSubmissions(who,[{...first,cfSubmissionId:26,creationTimeSeconds:start+5,problemRating:3100,tags:['graphs']}]);
      expect((await sql.get<{history_dirty:number}>('SELECT history_dirty FROM local_achievement_checkpoints WHERE handle_lower=?',[who]))?.history_dirty).toBe(0);
      await repo.refreshAchievements(who);
      expect((await repo.getAchievements(who)).items.find(x=>x.code==='topic_100_11')?.progressValue).toBe(1);
      await repo.saveSyncState(who,{lastSource:'relay'});
      await repo.refreshAchievements(who);
      expect((await repo.getAchievements(who)).items.find(x=>x.code==='first_strike_100')?.progressValue).toBe(0);
    } finally {close();}
  });
});
