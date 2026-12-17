import {expect,it,vi} from 'vitest';
import {trainAndRecommendOnDevice,buildCausalTrainingStream} from './index.js';
import type {CoachPick} from '@anodos/local-core';
import type {CfSubmissionRecord} from '@anodos/shared';

import * as adaptive from './adaptive.js';

it('keeps local recommendations when prediction throws after setup',()=>{
  const predict=vi.fn(()=>{throw Error('inference failed')});
  const coach=vi.spyOn(adaptive,'adaptiveCoach').mockReturnValue(null);
  try {
    const local=trainAndRecommendOnDevice(input).recommendations;
    expect(local.length).toBeGreaterThan(0);
    coach.mockReturnValue(predict);
    expect(trainAndRecommendOnDevice(input).recommendations).toEqual(local);
    expect(predict).toHaveBeenCalledTimes(1);
  } finally {coach.mockRestore()}
});

const catalog=[1100,1200,1300,1400].map((rating,i)=>({rating,contestId:2000+i,problemIndex:'A',name:'Sample',tags:['dp'],problemKey:(2000+i)+'-A',solvedCount:500}));
const input={handle:'synthetic',userRating:1200,feedbackEvents:[],submissions:[],solvedProblems:[],catalog,nowSec:3000};
function answer(feedback:CoachPick['feedback'],id=0):CoachPick{
  return {id:String(id),problem:'100-'+id,handle:'synthetic',shown:100,rating:1200,difficulty:1200,tags:'["dp"]',
    features:'[]',model:'3.3',outcome:'solved',attempts:'[]',answered:200+id,feedback};
}
it('moves ranked difficulty gradually without fabricating labels, even at cold start',()=>{
  const run=(picks:CoachPick[])=>trainAndRecommendOnDevice({...input,picks}).recommendations[0]!;
  const repeated=(value:CoachPick['feedback'])=>Array.from({length:12},(_,i)=>answer(value,i));
  expect(run([answer('easy')]).evidence.feedbackShift).toBeLessThan(30);
  expect(run(repeated('easy')).rating!).toBeGreaterThan(run(repeated('hard')).rating!);
  expect(run(repeated('easy')).evidence.feedbackShift).toBe(120);
  expect(run(repeated('dismissed')).rating).toBe(run([]).rating);
  expect(run(repeated('suitable')).evidence.feedbackShift).toBe(0);
  expect(run([{...answer('hard'),answered:4000}]).evidence.feedbackShift).toBe(0);
  expect(run([{...answer(null),problem:run([]).problemKey,outcome:'skipped'}]).problemKey).not.toBe(run([]).problemKey);
  expect(trainAndRecommendOnDevice({...input,mlEnabled:false,picks:repeated('easy')}).recommendations[0]?.evidence.feedbackShift).toBe(0);
});
it('acceptance after repeated mistakes stays positive, and future rating cannot change prior features',()=>{
  const submissions=Array.from({length:7},(_,i)=>({cfSubmissionId:i+1,creationTimeSeconds:i+10,problemKey:'111-A',
    problemRating:1200,contestId:111,tags:['dp'],verdict:i===6?'OK':'WRONG_ANSWER'} as CfSubmissionRecord));
  const stream=(userRating:number)=>buildCausalTrainingStream({...input,userRating,submissions,ratingHistory:[]});
  expect(stream(900).examples).toEqual(stream(2300).examples);
  expect(stream(900).examples.map(x=>x.outcomeLabel)).toEqual([0,1]);
});
