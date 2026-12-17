import { diffCalendarDays, unixSecondsToLocalDate, type CfRatingChangeRecord, type CfSubmissionRecord, type SolvedProblemRecord } from '@anodos/shared';
import type { AchievementEvaluation } from './achievements.js';

const topics = [
  ['2-sat','الإرضاء الثنائي'], ['binary search','البحث الثنائي'], ['bitmasks','أقنعة البتات'],
  ['brute force','البحث الشامل'], ['chinese remainder theorem','مبرهنة البواقي الصينية'],
  ['combinatorics','التوافقيات'], ['communication','التواصل'], ['constructive algorithms','الخوارزميات البنائية'],
  ['data structures','هياكل البيانات'], ['dfs and similar','البحث بالعمق'], ['divide and conquer','التقسيم والحل'],
  ['dp','البرمجة الديناميكية'], ['dsu','المجموعات المتباينة'], ['expression parsing','تحليل التعبيرات'],
  ['fft','تحويل فورييه السريع'], ['flows','التدفق'], ['games','الألعاب'], ['geometry','الهندسة'],
  ['graph matchings','المطابقة في الرسوم البيانية'], ['graphs','الرسوم البيانية'], ['greedy','الخوارزميات الجشعة'],
  ['hashing','التجزئة'], ['implementation','التنفيذ'], ['interactive','المسائل التفاعلية'], ['math','الرياضيات'],
  ['matrices','المصفوفات'], ['meet-in-the-middle','الالتقاء في المنتصف'], ['number theory','نظرية الأعداد'],
  ['probabilities','الاحتمالات'], ['schedules','الجدولة'], ['shortest paths','أقصر المسارات'], ['sortings','الترتيب'],
  ['string suffix structures','هياكل لواحق السلاسل'], ['strings','السلاسل النصية'], ['ternary search','البحث الثلاثي'],
  ['trees','الأشجار'], ['two pointers','المؤشران'],
] as const;

type Definition = readonly [code: string, category: string, target: number, titleEn: string, titleAr: string, descriptionEn: string, descriptionAr: string];
const consistency: Definition[] = [
  ['streak_7','consistency',7,'First Discipline','بداية الانضباط','Solve for 7 consecutive days.','حل مسألة جديدة في كل يوم من 7 أيام متتالية.'],
  ['streak_70','consistency',70,'Steady Resolve','الإرادة الراسخة','Solve for 70 consecutive days.','حل مسألة جديدة في كل يوم من 70 يومًا متتاليًا.'],
  ['streak_700','consistency',700,'Legendary Discipline','الانضباط الأسطوري','Solve for 700 consecutive days.','حل مسألة جديدة في كل يوم من 700 يوم متتالٍ.'],
];
const solving: Definition[] = [[10,'Newcomer','الوافد الجديد'],[100,'Problem Solver','حلّال المسائل'],[700,'Persistent Solver','الحلّال المثابر'],[4000,'Four Thousand Steps','أربعة آلاف خطوة']].map(
  ([count,en,ar]) => ['solved_'+count,'solving',Number(count),String(en),String(ar),'Solve '+count+' distinct problems.','حل '+count+' مسائل فريدة.'],
);
const difficulty: Definition[] = [1200,1600,1900,2200,3000].map(n => [
  'diff_'+n,'difficulty',n,'Difficulty '+n,'صعوبة '+n,
  n === 3000 ? 'Solve a problem rated exactly 3000.' : 'Solve a problem rated '+n+' or higher.',
  n === 3000 ? 'حل مسألة صعوبتها 3000 بالضبط.' : 'حل مسألة صعوبتها '+n+' أو أعلى.',
]);
const contests: Definition[] = [1,10,50,100].map(n => [
  n === 1 ? 'contest_first' : 'contest_'+n,'contests',n,n === 1 ? 'First Contest' : n+' Contests',n === 1 ? 'المسابقة الأولى' : n+' مسابقات',
  'Verified official participation in '+n+' contests.','مشاركة رسمية مثبتة في '+n+' مسابقات.',
]);
const records: Definition[] = [
  ['first_strike_100','records',100,'First Strike','الدقة المطلقة','Solve 100 distinct problems on the first verified attempt.','حل 100 مسألة فريدة من أول محاولة موثقة.'],
  ['exceptional_day_25','records',25,'Extraordinary Day','يوم استثنائي','Solve 25 distinct problems in one local day.','حل 25 مسألة فريدة في يوم واحد حسب توقيتك.'],
  ['flawless_30','records',30,'Flawless Chain','السلسلة المثالية','Solve 30 distinct problems in a row without a failed or unresolved attempt.','حل 30 مسألة فريدة متتالية دون محاولة فاشلة أو معلّقة.'],
  ['great_leap_200','records',200,'The Great Leap','القفزة الكبرى','Gain 200 rating points from the fourth rated contest onward.','اربح 200 نقطة تقييم في مسابقة واحدة ابتداءً من المسابقة المصنفة الرابعة.'],
];
export const LIVING_ACHIEVEMENTS: readonly Definition[] = [
  ...consistency, ...solving, ...difficulty,
  ...topics.map(([tag, ar], i): Definition => ['topic_100_'+i,'topics',100,tag,ar,'Solve 100 distinct problems tagged '+tag+'.','حل 100 مسألة فريدة في موضوع '+ar+'.']),
  ...contests, ...records,
];
export const LIVING_ACHIEVEMENT_CODES = new Set(LIVING_ACHIEVEMENTS.map(([code]) => code));

interface Input {
  solved: readonly SolvedProblemRecord[];
  submissions: readonly (CfSubmissionRecord & { priorAttempt?: boolean; priorAccept?: boolean })[];
  ratings: readonly CfRatingChangeRecord[];
  completeHistory: boolean;
}

export interface LivingAchievementProgress {
  values: Record<string, { value: number; earnedAt: string | null }>;
  day: string;
  streak: number;
  daily: number;
  solved: number;
  first: number;
  flawless: number;
  contests: number;
  lastContestAt: number;
}

const targets = new Map(LIVING_ACHIEVEMENTS.map(([code,,target]) => [code,target]));
const topicCodes = new Map<string,string>(topics.map(([tag], i) => [tag, 'topic_100_'+i]));

function record(progress: LivingAchievementProgress, code: string, score: number, seconds: number) {
  const previous = progress.values[code];
  if (score <= (previous?.value ?? 0)) return;
  progress.values[code] = {
    value: score,
    earnedAt: previous?.earnedAt ?? (score >= targets.get(code)! ? new Date(seconds * 1000).toISOString() : null),
  };
}

export function advanceLivingAchievements(
  input: Pick<Input, 'solved' | 'submissions' | 'completeHistory'> & { timezone?: string },
  progress: LivingAchievementProgress = { values: {}, day: '', streak: 0, daily: 0, solved: 0, first: 0, flawless: 0, contests: 0, lastContestAt: 0 },
): LivingAchievementProgress {
  const seen = new Set<string>();
  for (const problem of [...input.solved].sort((a,b) => a.firstAcceptedAt - b.firstAcceptedAt || a.firstSubmissionId - b.firstSubmissionId)) {
    if (seen.has(problem.problemKey)) continue;
    seen.add(problem.problemKey);
    const time = problem.firstAcceptedAt;
    const day = unixSecondsToLocalDate(time, input.timezone ?? 'UTC');
    if (day !== progress.day) {
      progress.streak = progress.day && diffCalendarDays(progress.day, day) === 1 ? progress.streak + 1 : 1;
      progress.daily = 0;
      progress.day = day;
      for (const [code] of consistency) record(progress, code, progress.streak, time);
    }
    record(progress, 'exceptional_day_25', ++progress.daily, time);
    progress.solved++;
    for (const [code] of solving) record(progress, code, progress.solved, time);
    for (const [code,,rating] of difficulty) {
      if (rating === 3000 ? problem.problemRating === rating : problem.problemRating !== null && problem.problemRating >= rating) {
        record(progress, code, problem.problemRating!, time);
      }
    }
    for (const tag of new Set(problem.tags.map(value => value.trim().toLowerCase()))) {
      const code = topicCodes.get(tag);
      if (code) record(progress, code, (progress.values[code]?.value ?? 0) + 1, time);
    }
  }

  if (!input.completeHistory) return progress;
  const attempted = new Set<string>();
  const accepted = new Set<string>();
  for (const submission of [...input.submissions].sort((a,b) => a.creationTimeSeconds - b.creationTimeSeconds || a.cfSubmissionId - b.cfSubmissionId)) {
    const { problemKey, creationTimeSeconds: time, verdict, priorAttempt, priorAccept } = submission;
    if (verdict === 'OK') {
      if (priorAccept || accepted.has(problemKey)) continue;
      accepted.add(problemKey);
      if (!priorAttempt && !attempted.has(problemKey)) record(progress, 'first_strike_100', ++progress.first, time);
      record(progress, 'flawless_30', ++progress.flawless, time);
    } else {
      // Pending events interrupt a verified chain until that part of the history is rebuilt.
      progress.flawless = 0;
    }
    attempted.add(problemKey);
  }
  return progress;
}

export function updateLivingContestAchievements(
  progress: LivingAchievementProgress,
  submissions: readonly { contestId: number; time: number }[],
  ratings: Input['ratings'],
): void {
  const participation = new Map<number, number>();
  for (const [id, time] of [
    ...ratings.map(r => [r.contestId, r.ratingUpdateTimeSeconds] as const),
    ...submissions.map(s => [s.contestId, s.time] as const),
  ]) participation.set(id, Math.min(participation.get(id) ?? time, time));
  for (const [code] of contests) delete progress.values[code];
  delete progress.values.great_leap_200;
  progress.contests = 0;
  progress.lastContestAt = 0;
  advanceLivingContestAchievements(progress, [...participation.values()]);
  [...new Map(ratings.map(r => [r.contestId,r])).values()]
    .sort((a,b) => a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds || a.contestId - b.contestId)
    .slice(3).forEach(r => record(progress, 'great_leap_200', r.newRating-r.oldRating, r.ratingUpdateTimeSeconds));
}

// The caller has verified these are new IDs occurring after the existing participation timeline.
export function advanceLivingContestAchievements(progress: LivingAchievementProgress, times: number[]): void {
  for (const time of times.sort((a,b) => a-b)) {
    progress.contests++;
    progress.lastContestAt = time;
    for (const [code] of contests) record(progress, code, progress.contests, time);
  }
}

export function toLivingAchievementEvaluations(progress: LivingAchievementProgress): Array<AchievementEvaluation & { earnedAt: string | null }> {
  return LIVING_ACHIEVEMENTS.map(([code,,targetValue]) => {
    const result = progress.values[code];
    const progressValue = result?.value ?? 0;
    return { code, progressValue, targetValue, unlocked: progressValue >= targetValue,
      progressPct: Math.min(100, Math.floor(progressValue / targetValue * 100)), earnedAt: result?.earnedAt ?? null };
  });
}

export function evaluateLivingAchievements(input: Input): ReturnType<typeof toLivingAchievementEvaluations> {
  const progress = advanceLivingAchievements(input);
  updateLivingContestAchievements(progress, input.submissions.flatMap(s =>
    s.contestId !== null && s.participantType === 'CONTESTANT' ? [{ contestId:s.contestId, time:s.creationTimeSeconds }] : []
  ), input.ratings);
  return toLivingAchievementEvaluations(progress);
}
