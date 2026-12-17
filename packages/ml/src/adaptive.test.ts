import {describe,expect,it} from 'vitest';
import {adaptiveCoach} from './adaptive.js';
import {compile} from './global-runtime.js';
import {trainAndRecommendOnDevice} from './engine.js';
import type {OnDeviceMlEngineInput,MlRecommendedProblem} from './types.js';

const now=1710000000;
const e:MlRecommendedProblem['evidence']={rating:1200,sample:0,solved:0,daysAway:null,
  feedbackShift:0,shortSession:false,priorFails:0,target:1200,intent:'practice'};
function fixture(n:number,solved:boolean):OnDeviceMlEngineInput {
  const problem=(i:number)=>({contestId:i,problemKey:i+'-A',problemIndex:'A',name:'A'+i,
    rating:1200,tags:['dp'],solvedCount:i});
  return {handle:solved?'one':'two',userRating:1200,solvedProblems:[],nowSec:now,feedbackEvents:[],
    catalog:Array.from({length:8},(_,i)=>({...problem(10000+i),rating:900+100*i})),
    submissions:Array.from({length:n},(_,i)=>({...problem(i+1),problemName:'A',problemRating:1200,
      cfSubmissionId:i+1,creationTimeSeconds:now-90000-i*1000,participantType:'PRACTICE',
      verdict:solved?'OK':'WRONG_ANSWER',programmingLanguage:'C++'}))};
}
describe('global and local adaptation',()=>{
  it('retains existing ordering for empty and short histories and skips retries',()=>{
    for(const n of [0,5,19]){
      const x=fixture(n,false);
      const order=(legacyOnly:boolean)=>trainAndRecommendOnDevice({...x,legacyOnly}).recommendations.map(r=>r.problemKey);
      expect(order(false)).toEqual(order(true));
    }
    const fn=adaptiveCoach(fixture(40,true),now)!;
    expect(fn(1200,{...e,priorFails:1})!.adjustment).toBe(0);
    expect(fn(NaN,e)).toBeNull();
    expect(adaptiveCoach({...fixture(40,true),mlEnabled:false},now)).toBeNull();
    expect(()=>compile({version:'bad',trees:[]})).toThrow();
  });
  it('isolates accounts, excludes future events, counts only settled outcomes, deduplicates and caps history',()=>{
    const x=fixture(50,false);
    const a=adaptiveCoach(x,now)!;
    const prediction=a(1200,e)!;
    expect(adaptiveCoach(fixture(50,true),now)!(1200,e)!.probability).toBeGreaterThan(prediction.probability);
    expect(prediction.wins).toBe(0);
    x.submissions.push(...x.submissions,{...x.submissions[0]!,cfSubmissionId:100,creationTimeSeconds:now+1,verdict:'OK'});
    expect(adaptiveCoach(x,now)!(1200,e)).toEqual(prediction);
    x.submissions.push({...x.submissions[0]!,cfSubmissionId:101,creationTimeSeconds:now-80000,verdict:'OK'});
    expect(adaptiveCoach(x,now)!(1200,e)!.wins).toBe(1);
    expect(a(1200,e)).toEqual(prediction);
    const next=fixture(1,true).submissions[0]!;
    x.submissions.push({...next,problemKey:'55-B',cfSubmissionId:102,creationTimeSeconds:now-5});
    expect(adaptiveCoach(x,now)!(1200,e)!.n).toBe(50);
    expect(adaptiveCoach(fixture(2200,true),now)!(1200,e)!.attempts).toBe(2000);
  });
});

it('does not move global estimates toward unsupported personal evidence',()=>{
  const a=adaptiveCoach(fixture(12,true),now)!(1200,e)!;
  expect(a.probability).toBe(a.global);
  const b=adaptiveCoach(fixture(60,false),now)!(2100,e)!;
  expect(b.probability).toBe(b.global);
});
