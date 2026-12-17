import { describe, expect, it } from 'vitest';
import { AnodosLocalRepository } from '@anodos/local-core';
import { openPlatformSqliteExecutor } from './sqlite-adapter.web';

describe('Web SQLite achievement updates', () => {
  it('initializes progress while a screen opens during sync without overlapping savepoints', async () => {
    const sql=await openPlatformSqliteExecutor();
    const repo=new AnodosLocalRepository(sql);
    const handle='qa_wasm';
    const submission=(id: number)=>({
      cfSubmissionId:id, contestId:1, problemIndex:'A', problemKey:'test-'+id, problemName:'Fixture',
      problemRating:1500, tags:['dp'], verdict:'OK', programmingLanguage:'C++',
      creationTimeSeconds:1700000000+id, participantType:'PRACTICE',
    });
    await repo.upsertSubmissions(handle,Array.from({length:9},(_,i)=>submission(i+1)));
    await repo.saveSyncState(handle,{lastSource:'direct',backfillComplete:true});
    const [view]=await Promise.all([repo.getAchievements(handle),repo.refreshAchievements(handle)]);
    expect(view.items.find(row=>row.code==='solved_10')?.progressValue).toBe(9);
    await repo.upsertSubmissions(handle,[submission(10)]);
    await repo.refreshAchievements(handle);
    expect((await repo.getAchievements(handle)).items.find(row=>row.code==='solved_10')).toMatchObject({unlocked:true,progressValue:10});
  });
});
