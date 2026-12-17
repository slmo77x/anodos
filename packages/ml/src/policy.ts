import type { MlRecommendedProblem, OnDeviceMlEngineInput } from './types.js';
import type { RecommendedProblem } from '@anodos/training';
import type { PointInTimeUserContext } from './features.js';

export function practicePolicy(input: OnDeviceMlEngineInput, ctx: PointInTimeUserContext) {
  const enabled = input.mlEnabled !== false;
  const recent = new Map<string, boolean>();
  const history = new Map<string, Map<string, boolean>>();
  const latest = new Map<string, number>();
  const center = Math.min(3500,input.userRating || 900);
  const goalTopics = new Set(input.goal?.weakTopics?.map(tag=>tag.trim().toLowerCase()));
  const shortSession = (input.goal?.dailyMinutes ?? 60) < 30;
  const answers = (input.picks ?? []).filter(p=>p.answered && p.answered<=ctx.nowSec && p.feedback && p.feedback!=='dismissed')
    .sort((a,b)=>b.answered!-a.answered!).slice(0,24)
    .map(p=>({tags:JSON.parse(p.tags) as string[], delta:p.feedback==='easy'?1:p.feedback==='hard'?-1:0}));
  if (enabled) for (const s of [...input.submissions].sort((a,b)=>b.creationTimeSeconds-a.creationTimeSeconds)) {
    if (s.creationTimeSeconds>ctx.nowSec || !s.verdict || ['TESTING','COMPILATION_ERROR','SKIPPED'].includes(s.verdict)) continue;
    const record = (map:Map<string,boolean>)=>{
      if (map.size<10 || map.has(s.problemKey)) map.set(s.problemKey,!!map.get(s.problemKey)||s.verdict==='OK');
    };
    record(recent);
    for (const raw of s.tags) {
      const tag=raw.toLowerCase();
      if (!latest.has(tag)) latest.set(tag,s.creationTimeSeconds);
      if (!history.has(tag)) history.set(tag,new Map());
      record(history.get(tag)!);
    }
  }
  const momentum = [...recent.values()].reduce((n,ok)=>n+(ok?5:-7),0);
  return (p: RecommendedProblem) => {
    const tag = p.topicFocus;
    const sample = history.get(tag)?.size ?? 0;
    const solved = [...(history.get(tag)?.values() ?? [])].filter(Boolean).length;
    const daysAway = latest.has(tag) ? Math.floor((ctx.nowSec-latest.get(tag)!)/86400) : null;
    const perceived = input.feedbackEvents.filter(f=>f.createdAtSec<=ctx.nowSec && f.tags.includes(tag) &&
      (f.eventType==='too_hard' || f.eventType==='too_easy')).slice(0,8);
    const shift = enabled ? perceived.reduce((n,f)=>n+(f.eventType==='too_hard'?-16:16),0) + answers.reduce((n,a)=>n+a.delta*(a.tags.includes(tag)?24:6),0) : 0;
    const feedbackShift = Math.max(-120,Math.min(120,shift));
    const priorFails = enabled ? ctx.failedAttemptCounts.get(p.problemKey) ?? 0 : 0;
    const focus = goalTopics.has(tag);
    const weak = sample >= 3 && solved/sample < 0.6;
    const review = daysAway !== null && daysAway>=21;
    const target = Math.max(800, Math.min(3500, center + (recent.size>=5 ? 45 : 0) + momentum + feedbackShift -
      (weak ? 120 : review ? 40 : 0) - (shortSession ? 80 : 0)));
    const intent = priorFails ? 'retry' : weak ? 'foundation' : review ? 'review' :
      !sample && recent.size>=5 ? 'explore' : input.userRating && p.rating! > input.userRating+50 ? 'challenge' : 'practice';
    const evidence: MlRecommendedProblem['evidence'] = { rating: input.userRating, sample, solved, daysAway,
      feedbackShift, shortSession, priorFails, target, intent };
    const bonus = (focus ? 16 : 0) + (weak ? 10 : review ? 9 : intent==='explore' ? 4 : 0) -
      Math.min(42,Math.abs(p.rating!-target)*0.12) - (p.tags.length ? 0 : 12);
    const [reasonEn,reasonAr] = {
      retry: ['Try again. Unsuccessful attempts so far: '+priorFails+'.', 'جرّب هذه المسألة مجدداً. عدد محاولاتك السابقة دون حلّ مقبول هو '+priorFails+'.'],
      foundation: ['Practise a topic where you solved '+solved+' of the last '+sample+' problems.', 'تدرّب على هذه المهارة لتحسين حصيلتك الأخيرة ⁦'+solved+' / '+sample+'⁩.'],
      review: ['Review a skill you last practised '+daysAway+' days ago.', 'راجع مهارة مضى على آخر تدريب لك فيها '+daysAway+' يوماً.'],
      explore: ['Try a topic missing from your recorded practice.', 'جرّب موضوعاً لم يظهر في سجلّ تدريبك.'],
      challenge: ['A step up, '+(p.rating!-input.userRating!)+' points above your rating.', 'تحدٍّ تدريجي يزيد على تقييمك بمقدار '+(p.rating!-input.userRating!)+' نقطة.'],
      practice: input.userRating ? ['Your training target is '+target+'. This problem is rated '+p.rating+'.','صعوبة المسألة '+p.rating+'، والمستوى المستهدف لتدريبك '+target+'.'] :
        ['No rating yet. Starting target '+target+'.', 'ليس لديك تقييم بعد، لذا اخترنا مستوى '+target+' كبداية.'],
    }[intent] as [string,string];
    return {evidence,bonus,reasonEn,reasonAr};
  };
}
