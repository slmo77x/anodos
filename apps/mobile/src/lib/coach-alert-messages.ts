import type { AlertKind, CoachAlert } from './coach-alert-rules';

type Pair = readonly [en: string, ar: string];
const titles: Record<AlertKind, Pair> = {
  absence: ['Time to practise?', 'هل لديك وقت للتدريب؟'],
  training: ['Resume your practice', 'عُد إلى التدريب'],
  streak: ['Keep your streak going', 'حافظ على سلسلة تدريبك'],
  month: ['A fresh start', 'استأنف التدريب بخطوة صغيرة'],
  weekly: ['Your week in review', 'حصيلة الأسبوع'],
  announcement: ['New Codeforces contest', 'مسابقة جديدة على Codeforces'],
  contest: ['Upcoming Codeforces contest', 'اقترب موعد مسابقة Codeforces'],
  achievement: ['Achievement unlocked', 'حصلت على وسام جديد'],
  result: ['Contest result available', 'صدرت نتيجة المسابقة'],
  record: ['New personal best', 'أعلى تقييم لك حتى الآن'],
  return: ['Back in practice', 'عدت إلى التدريب'],
};
export const ALERT_MESSAGES: Record<AlertKind, Pair[]> = {
  absence: [['Open your coach and choose a problem that fits your schedule.', 'افتح المدرب واختر مسألة تناسب وقتك اليوم.']],
  training: [['Your last recorded solve was a few days ago. Pick a problem to continue.', 'مضت أيام على آخر حلّ مسجّل. اختر مسألة لتستأنف تدريبك.'],
    ['Ready to practise again? Review your suggestions and choose one problem.', 'هل أنت مستعد للعودة؟ راجع اقتراحات المدرب واختر مسألة واحدة.']],
  streak: [['If you haven’t solved a new problem today, choose one before the day ends.', 'إن لم تحلّ مسألة جديدة اليوم، فاختر واحدة قبل نهاية اليوم.']],
  month: [['Start with one short exercise after your break. Open your coach to choose it.', 'بعد فترة الانقطاع، اختر من اقتراحات المدرب مسألة قصيرة لتبدأ بها.']],
  weekly: [['See which days you practised and review your progress.', 'راجع أيام تدريبك وتقدّمك هذا الأسبوع في صفحة الإحصائيات.']],
  announcement: [['Check the local start time and plan your practice.', 'اطّلع على موعد البداية بتوقيتك المحلي ونظّم وقت التدريب.']],
  contest: [['Check the local start time and get ready to participate.', 'تحقّق من وقت البداية بتوقيتك المحلي واستعدّ للمشاركة.']],
  achievement: [['Open Achievements to see what you accomplished.', 'افتح صفحة الإنجازات لمعرفة كيف حصلت على الوسام.']],
  result: [['Review your performance and the problems you can revisit.', 'راجع أداءك وحدّد المسائل التي تريد التدرب عليها مجدداً.']],
  record: [['See the contest that brought your rating to a new high.', 'راجع أداءك في المسابقة التي حققت فيها هذا التقييم.']],
  return: [['Your latest solve has been recorded. Pick your next problem.', 'سجّلنا حلّك الأخير. اختر المسألة التالية لمواصلة التدريب.']],
};
export function composeCoachAlert(item: CoachAlert, locale:'en'|'ar', privateDetails:boolean, index:number) {
  const i=locale==='ar'?1:0;
  const lines=ALERT_MESSAGES[item.kind];
  const action=lines[index%lines.length]![i];
  const detail=!privateDetails && item.detail ? item.detail.replace(/[\r\n\u202a-\u202e]/g,' ').trim() : '';
  return {title:titles[item.kind][i],body:detail ? '⁨'+detail+'⁩\n'+action : action};
}
