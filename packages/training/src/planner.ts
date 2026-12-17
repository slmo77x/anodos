import {
  addCalendarDays,
  getDayOfWeek,
  getTodayLocalDate,
  getWeekStartMonday,
  type CatalogProblem,
  type CfSubmissionRecord,
  type SolvedProblemRecord,
} from '@anodos/shared';
import { computeRecommendations, type RecommendedProblem, type TrainingGoalConfig } from './recommender.js';

export type PlanItemType = 'mission' | 'review' | 'stretch';

export interface WeeklyPlanItem {
  dayIndex: number; // 0 (Mon) .. 6 (Sun)
  scheduledDate: string; // YYYY-MM-DD
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  tags: string[];
  itemType: PlanItemType;
  reason: string;
  reasonAr?: string;
  status: 'pending' | 'completed' | 'skipped';
  verifiedSubmissionId: number | null;
  url: string;
}

export interface GeneratedWeeklyPlan {
  weekStartDate: string;
  weekEndDate: string;
  summaryNote: string;
  summaryNoteAr: string;
  items: WeeklyPlanItem[];
}

/**
 * Generates a structured 7-day weekly training plan honoring user's training days,
 * daily time budget, weekly solve target, unfinished review problems, and stretch progression.
 */
export function generateWeeklyTrainingPlan(input: {
  userRating: number | null;
  solvedProblems: SolvedProblemRecord[];
  submissions: CfSubmissionRecord[];
  catalog: CatalogProblem[];
  goal: Omit<TrainingGoalConfig,'targetRating'> & { targetRating?: number };
  ranked?: RecommendedProblem[];
  timezone: string;
  nowMs?: number;
  previouslyRecommendedKeys?: ReadonlySet<string>;
}): GeneratedWeeklyPlan {
  const today = getTodayLocalDate(input.timezone, input.nowMs ?? Date.now());
  const weekStartDate = getWeekStartMonday(today);
  const weekEndDate = addCalendarDays(weekStartDate, 6);

  const activeDaySet = new Set(input.goal.trainingDays.length > 0 ? input.goal.trainingDays : [1, 2, 3, 4, 5]);
  const scheduledDays: Array<{ dayIndex: number; date: string }> = [];
  for (let i = 0; i < 7; i++) {
    const date = addCalendarDays(weekStartDate, i);
    const dow = getDayOfWeek(date); // 0=Sun..6=Sat
    if (date >= today && activeDaySet.has(dow)) {
      scheduledDays.push({ dayIndex: i, date });
    }
  }
  if (scheduledDays.length === 0) {
    // Keep a requested end-of-week session actionable.
    scheduledDays.push({ dayIndex: (getDayOfWeek(today)+6)%7, date: today });
  }

  // Problems per session scales realistically with dailyMinutes (approx 25-35 min/problem, 1..3/day)
  const capacityPerDay = Math.max(1, Math.min(3, Math.round(input.goal.dailyMinutes / 35)));
  const totalTarget = Math.max(1,Math.min(input.goal.weeklySolveTarget,scheduledDays.length*capacityPerDay,21));

  const recommendations = input.ranked ?? computeRecommendations({
    userRating: input.userRating,
    solvedProblems: input.solvedProblems,
    submissions: input.submissions,
    catalog: input.catalog,
    goal: input.goal,
    previouslyRecommendedKeys: input.previouslyRecommendedKeys,
    limit: totalTarget + 4,
  });

  const baseRating = input.userRating && input.userRating > 0 ? input.userRating : 900;
  const items: WeeklyPlanItem[] = [];

  for (let idx = 0; idx < Math.min(totalTarget, recommendations.length); idx++) {
    const rec: RecommendedProblem = recommendations[idx]!;
    const daySlot = scheduledDays[idx % scheduledDays.length]!;
    let itemType: PlanItemType = 'mission';
    if (rec.reasonCode === 'RETRY_ATTEMPTED') {
      itemType = 'review';
    } else if (rec.rating !== null && rec.rating >= baseRating + 100) {
      itemType = 'stretch';
    }

    items.push({
      dayIndex: daySlot.dayIndex,
      scheduledDate: daySlot.date,
      problemKey: rec.problemKey,
      problemName: rec.name,
      problemRating: rec.rating,
      tags: rec.tags,
      itemType,
      reason: rec.reasonText,
      reasonAr: rec.reasonTextAr,
      status: 'pending',
      verifiedSubmissionId: null,
      url: rec.url,
    });
  }

  items.sort((a, b) => a.dayIndex - b.dayIndex);

  const reviewCount = items.filter((i) => i.itemType === 'review').length;
  const stretchCount = items.filter((i) => i.itemType === 'stretch').length;
  const summaryNote = `${items.length} curated problems across ${scheduledDays.length} training days (${reviewCount} review, ${stretchCount} stretch, target band ${input.goal.preferredMinRating}–${input.goal.preferredMaxRating}).`;
  const summaryNoteAr = `${items.length} مسألة مختارة موزعة على ${scheduledDays.length} أيام تدريب (${reviewCount} مراجعة، ${stretchCount} تحدٍّ، نطاق الصعوبة ${input.goal.preferredMinRating}–${input.goal.preferredMaxRating}).`;

  return {
    weekStartDate,
    weekEndDate,
    summaryNote,
    summaryNoteAr,
    items,
  };
}

/**
 * Automatically verifies and updates plan item statuses whenever Codeforces confirms an ACCEPTED submission.
 */
export function reconcilePlanItemsWithSolves<
  T extends { problemKey: string; status: string; verifiedSubmissionId?: number | null },
>(items: T[], solvedProblems: SolvedProblemRecord[]): { updatedItems: T[]; newlyVerifiedKeys: string[] } {
  const solvedMap = new Map(solvedProblems.map((sp) => [sp.problemKey, sp]));
  const newlyVerifiedKeys: string[] = [];

  const updatedItems = items.map((item) => {
    const solved = solvedMap.get(item.problemKey);
    if (solved && item.status !== 'completed') {
      newlyVerifiedKeys.push(item.problemKey);
      return {
        ...item,
        status: 'completed',
        verifiedSubmissionId: solved.firstSubmissionId,
      };
    }
    return item;
  });

  return { updatedItems, newlyVerifiedKeys };
}

/**
 * Translates stored weekly plan summary notes cleanly into Arabic or English,
 * even for plans generated before the user switched language.
 */
export function localizePlanSummary(
  summaryNote: string,
  meta: { totalItems: number; items: Array<{ itemType: string; scheduledDate: string }> },
  locale: 'en' | 'ar',
): string {
  if (locale === 'en') return summaryNote;
  const reviewCount = meta.items.filter((i) => i.itemType === 'review').length;
  const stretchCount = meta.items.filter((i) => i.itemType === 'stretch').length;
  const dayCount = new Set(meta.items.map((i) => i.scheduledDate)).size || 1;
  const bandMatch = summaryNote.match(/target band\s+(\d+[–-]\d+)/i);
  const bandSuffix = bandMatch ? `، نطاق الصعوبة ${bandMatch[1]}` : '';
  return `${meta.totalItems} مسألة مختارة موزعة على ${dayCount} أيام تدريب (${reviewCount} مراجعة، ${stretchCount} تحدٍّ${bandSuffix}).`;
}

/**
 * Translates stored weekly plan item rationales cleanly into Arabic or English.
 */
export function localizePlanItemReason(
  reason: string,
  meta: { itemType: string; problemRating: number | null; tags: string[] },
  locale: 'en' | 'ar',
  translateTag: (tag: string, loc: 'en' | 'ar') => string,
): string {
  if (locale === 'en') return reason;
  if (/[\u0600-\u06FF]/.test(reason)) return reason;

  // Plans from earlier versions keep the original English explanation.
  const numbers = reason.match(/\d+/g) ?? [];
  if (/^Try again/.test(reason) && numbers.length) return 'عُد إلى هذه المسألة. عدد محاولاتك السابقة دون حلّ مقبول هو '+numbers[0]+'.';
  if (/^Practise a topic where/.test(reason) && numbers.length===2) return 'حصيلتك الأخيرة في هذه المهارة ⁦'+numbers[0]+' / '+numbers[1]+'⁩. تدرّب عليها لتحسينها.';
  if (/^Review a skill/.test(reason) && numbers.length) return 'مضى على آخر تدريب لك في هذه المهارة '+numbers[0]+' يوماً.';
  if (/^Try a topic missing/.test(reason)) return 'جرّب موضوعاً لم يظهر في سجلّ تدريبك عند إعداد الخطة.';
  if (/^A step up/.test(reason) && numbers.length) return 'صعوبة المسألة أعلى من تقييمك عند إعداد الخطة بمقدار '+numbers[0]+' نقطة.';
  if (/^(Your training target|Practise near your training target|No rating yet)/.test(reason) && numbers.length)
    return 'صعوبة المسألة '+(meta.problemRating ?? '—')+'، والمستوى المستهدف عند إعداد الخطة '+numbers[0]+'.';
  const retryMatch = reason.match(/logged\s+(\d+)\s+unsuccessful/i);
  if (retryMatch) {
    return `سبق أن سجلت ${retryMatch[1]} محاولة دون حلّ مقبول. جرّب المسألة مجدداً.`;
  }
  const focusMatch = reason.match(/Targets focus topic "([^"]+)" at rating (\d+) \((\d+) solved/i);
  if (focusMatch) {
    return `تدرّب على موضوع «${translateTag(focusMatch[1]!, 'ar')}» بصعوبة ${focusMatch[2]} (${focusMatch[3]} مسألة محلولة حتى الآن).`;
  }
  const stretchMatch = reason.match(/Stretch problem \(\+(\d+) above/i);
  if (stretchMatch) {
    return `مسألة تحدٍّ (+${stretchMatch[1]} فوق تقييمك الحالي) لدفع مستواك نحو التقييم المستهدف.`;
  }
  const bandMatch = reason.match(/Rated (\d+).*inside your (\d+[–-]\d+)/i);
  if (bandMatch) {
    return `بصعوبة ${bandMatch[1]} — ترسّخ السرعة والدقة ضمن نطاق تدريبك (${bandMatch[2]}).`;
  }
  const primaryTag = meta.tags[0] ? translateTag(meta.tags[0], 'ar') : 'المهارات الأساسية';
  if (meta.itemType === 'review') {
    return `مراجعة موصى بها في «${primaryTag}» لإكمال مسألة حاولت حلّها سابقاً.`;
  }
  if (meta.itemType === 'stretch') {
    return `مسألة تحدٍّ في «${primaryTag}» بصعوبة ${meta.problemRating ?? '—'} لرفع مستواك تدريجياً.`;
  }
  return `مهمة تدريبية في «${primaryTag}» بصعوبة ${meta.problemRating ?? '—'} للتدرّب على هذا الموضوع.`;
}
