import raw from './global-model.json';
import {compile, type Model} from './global-runtime.js';
import type {OnDeviceMlEngineInput, MlRecommendedProblem} from './types.js';

export const coachVersion = 'g4extended';
const DAY=86400;
const ignored=new Set(['TESTING','SKIPPED','FAILED','PARTIAL','SUBMITTED','CHALLENGED','REJECTED']);
let score: ReturnType<typeof compile>|null|undefined;
const clip=(n:number)=>Math.max(0,Math.min(1,n));

// Rebuild from canonical local records. No shared account state or incremental double counting.
export function adaptiveCoach(input:OnDeviceMlEngineInput,now:number) {
  if(input.mlEnabled===false) return null;
  if(score===undefined) {
    try { if(!Number.isFinite(raw.cold)||raw.cold<=0||raw.cold>=1)throw Error('Invalid prior'); score=compile(raw as unknown as Model); } catch { score=null; }
  }
  const predict=score;
  if(!predict) return null;
  const rating=input.userRating && input.userRating>0 ? input.userRating : 0;
  const unique=new Map<number,(typeof input.submissions)[number]>();
  for(const s of input.submissions){
    if(s.creationTimeSeconds<=now && s.verdict && !ignored.has(s.verdict)) unique.set(s.cfSubmissionId,s);
  }
  const history=[...unique.values()].sort((a,b)=>b.creationTimeSeconds-a.creationTimeSeconds||b.cfSubmissionId-a.cfSubmissionId).slice(0,2000);
  const sends=history.length;
  const problems=new Map<string,{first:number;ok:number;d:number|null}>();
  for(const s of history){
    const item=problems.get(s.problemKey);
    problems.set(s.problemKey,{first:s.creationTimeSeconds,d:s.problemRating,
      ok:s.verdict==='OK'?s.creationTimeSeconds:item?.ok??Infinity});
  }
  let n=0,wins=0,mean=0,rated=0,recent_n=0,recent_wins=0;
  const lanes=new Map<number,{n:number;wins:number}>();
  const last=history[0]?.creationTimeSeconds??now;
  const previous=now-(1+Math.floor((now-last)/(14*DAY)))*14*DAY;
  for(const a of problems.values()){
    // Right-censor even successes until the full observation window is closed.
    if(a.first+DAY>=now)continue;
    const y=Number(a.ok<=a.first+DAY);
    n++;wins+=y;
    if(a.first>=previous){recent_n++;recent_wins+=y;}
    if(a.d==null) continue;
    rated++;mean+=a.d;
    const k=Math.floor(a.d/200);
    const lane=lanes.get(k)??{n:0,wins:0};
    lane.n++;lane.wins+=y;lanes.set(k,lane);
  }
  let prior=0,at=0;
  for(const change of input.ratingHistory??[]){
    if(change.ratingUpdateTimeSeconds<previous && change.ratingUpdateTimeSeconds>=at){
      prior=change.newRating;at=change.ratingUpdateTimeSeconds;
    }
  }
  const snapshot={r:rating,sends,n,wins,mean_d:rated?mean/rated:0,recent_n,recent_wins,
    idle:(now-last)/DAY,drift:rating && prior>0 ? rating-prior:0};
  const predictions = new Map<number, number>();
  return (d:number,e:MlRecommendedProblem['evidence'])=>{
    const global=predictions.get(d) ?? predict({...snapshot,d});
    if(global===null)return null;
    predictions.set(d, global);
    const lane=lanes.get(Math.floor(d/200))??{n:0,wins:0};
    const personal=(lane.wins+10*(wins+1)/(n+2))/(lane.n+10);
    const supported = sends >= 20 && n >= 5 && lane.n >= 5;
    const support=supported ? lane.n/(lane.n+40)*rated/n : 0;
    const adjusted=global+support*(personal-global);
    const reliability=n/(n+8);
    const probability=n===0 ? raw.cold : !supported ? global : raw.cold+reliability*(adjusted-raw.cold);
    // Preserve the old policy for sparse histories and retries. The classifier was fitted on first attempts.
    const strength=sends<20 || e.priorFails || n<5 ? 0 : reliability*(rated/n);
    const center=e.intent==='challenge' || e.intent==='explore' ? .86 : e.intent==='foundation' ? .95 : .91;
    const fit=1-clip(Math.abs(probability-center)/.15);
    const adjustment=Number((strength*10*(fit-.5)).toFixed(3));
    return {global,personal,adjusted,probability,adjustment,n,wins,recent_n,recent_wins,attempts:sends,center,strength};
  };
}
