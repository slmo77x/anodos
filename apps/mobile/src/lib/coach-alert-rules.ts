import { addCalendarDays, diffCalendarDays, msToLocalDate } from '@anodos/shared';

export const HOUR = 3_600_000;
export const DAY = HOUR * 24;
export const DEFAULT_ALERTS = {
  enabled: false, contests: true, training: true, streak: false, achievements: true,
  results: true, weekly: false, long: true, privateDetails: true, quiet: true,
  quietStart: '23:00', quietEnd: '07:00', streakAt: '20:00',
};
export type CoachAlertPreferences = typeof DEFAULT_ALERTS;
export function permissionAction(granted:boolean, canAskAgain:boolean) {
  return granted ? 'enabled' : canAskAgain ? 'request' : 'settings';
}
export const FIRST_INSTALL_ALERTS: CoachAlertPreferences = {
  ...DEFAULT_ALERTS, enabled: true, streak: true, weekly: true, long: true,
};
export type AlertKind = 'absence' | 'training' | 'month' | 'streak' | 'weekly' | 'announcement' | 'contest' | 'achievement' | 'result' | 'record' | 'return';
export interface CoachAlert {
  key: string;
  kind: AlertKind;
  at: number;
  until: number;
  path: string;
  detail?: string;
  variation?: number;
}
export interface AlertInput {
  now: number;
  zone: string;
  locale?: 'ar' | 'en';
  prefs: CoachAlertPreferences;
  lastOpen: number;
  lastSolve?: number;
  freshThrough: number;
  currentStreak: number;
  solvedToday: boolean;
  solvedWeek: number;
  weeklyDetail?: string;
  upcoming: readonly { id: number; name: string; startMs: number }[];
  contestsFresh: boolean;
  newContestIds: ReadonlySet<number>;
  events: CoachAlert[];
}

function localClock(date: number, zone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(date);
}

export function clockOnDay(day: string, clock: string, zone: string): number {
  let time = Date.parse(day + 'T' + clock + ':00Z');
  const intended = Date.parse(day + 'T' + clock + ':00Z');
  for (let i = 0; i < 3; i++) {
    const local = Date.parse(msToLocalDate(time, zone) + 'T' + localClock(time,zone) + ':00Z');
    if (local === intended) return time;
    time += intended - local;
  }
  // Non-existent wall times during a DST transition are skipped.
  return Number.NaN;
}

function quietUntil(time: number, input: AlertInput): number {
  const { prefs, zone } = input;
  if (!prefs.quiet || prefs.quietStart === prefs.quietEnd) return time;
  const clock = localClock(time,zone);
  const wraps = prefs.quietStart > prefs.quietEnd;
  const quiet = wraps ? clock >= prefs.quietStart || clock < prefs.quietEnd : clock >= prefs.quietStart && clock < prefs.quietEnd;
  if (!quiet) return time;
  let day = msToLocalDate(time,zone);
  if (wraps && clock >= prefs.quietStart) day = addCalendarDays(day,1);
  return clockOnDay(day,prefs.quietEnd,zone);
}

export function planCoachAlerts(input: AlertInput): CoachAlert[] {
  const { now, prefs, lastOpen, lastSolve, zone, freshThrough } = input;
  if (!prefs.enabled) return [];
  const items: CoachAlert[] = [];
  const nudge = (kind: AlertKind, at: number, until: number, key: string, variation?: number) => {
    items.push({ kind, key, at, until, path: '/train', variation });
  };
  if (prefs.training && lastOpen > 0) nudge('absence',lastOpen+DAY,lastOpen+2*DAY,'absence:'+lastOpen);
  if (lastSolve !== undefined && freshThrough > now && (prefs.training || prefs.long)) {
    const elapsed = Math.floor((now-lastSolve)/DAY);
    const previous = Math.max(3,Math.floor(elapsed/3)*3);
    const milestones = new Set([previous,previous+3,30]);
    for (const day of milestones) {
      const at = lastSolve + day*DAY;
      if (at > freshThrough || now >= at+DAY) continue;
      if (day === 30 && prefs.long) nudge('month',at,Math.min(freshThrough,at+DAY),'month:'+lastSolve,day/3);
      else if (prefs.training) nudge('training',at,Math.min(freshThrough,at+DAY),'training:'+lastSolve+':'+day,day/3);
    }
  }
  const today = msToLocalDate(now,zone);
  if (prefs.streak && input.currentStreak > 0 && !input.solvedToday) {
    const at = clockOnDay(today,prefs.streakAt,zone);
    if (at <= freshThrough) nudge('streak',at,Math.min(freshThrough,clockOnDay(addCalendarDays(today,1),'00:00',zone)),'streak:'+today);
  }
  if (prefs.weekly && input.solvedWeek > 0 && freshThrough > now) {
    const weekDay = new Date(today+'T00:00:00Z').getUTCDay();
    const sunday = addCalendarDays(today,(7-weekDay)%7);
    const at = clockOnDay(sunday,'19:00',zone);
    if (at <= freshThrough) items.push({ kind:'weekly', key:'weekly:'+sunday, at, until:Math.min(at+4*HOUR,freshThrough), path:'/analytics', detail:input.weeklyDetail ?? String(input.solvedWeek) });
  }
  if (prefs.contests && input.contestsFresh) for (const contest of input.upcoming) {
    const path = '/contest/'+contest.id;
    const at = contest.startMs-HOUR;
    const date = new Intl.DateTimeFormat(input.locale ?? 'en', { dateStyle:'medium', timeStyle:'short', timeZone:zone }).format(contest.startMs);
    const detail = contest.name+' · '+date;
    if (at >= now) items.push({ kind:'contest',key:'contest:'+contest.id,at,until:contest.startMs,path,detail });
    if (input.newContestIds.has(contest.id)) items.push({ kind:'announcement',key:'announcement:'+contest.id,
      at:now+5000,until:Math.min(now+6*HOUR,contest.startMs),path,detail });
  }
  items.push(...input.events.filter(item => item.kind === 'achievement' ? prefs.achievements :
    item.kind === 'return' ? prefs.training : prefs.results));
  const reminder = new Set<AlertKind>(['absence','training','month','streak']);
  const afterQuiet = items.map(item => ({ ...item, at: quietUntil(Math.max(now+5000,item.at),input) }))
    .filter(item => item.at < item.until && !(input.solvedToday && reminder.has(item.kind) && msToLocalDate(item.at,zone)===today));
  // One motivational notice per day. A one-off app nudge may move to the next available day.
  const motivational = new Set<AlertKind>(['absence','training','month','streak','return']);
  const priorities: Partial<Record<AlertKind,number>> = { month:0, return:1, streak:2, training:3, absence:4 };
  const chosen = new Set<string>();
  const seen = new Set<string>();
  return afterQuiet.sort((a,b) => (priorities[a.kind] ?? 0)-(priorities[b.kind] ?? 0) || a.at-b.at)
    .filter(item => {
      if(seen.has(item.key)) return false;
      seen.add(item.key);
      if (!motivational.has(item.kind)) return true;
      const day = msToLocalDate(item.at,zone);
      if (chosen.has(day)) return false;
      chosen.add(day);
      return true;
    });
}

export function daysBetweenSolves(previous: number, current: number, zone: string) {
  return diffCalendarDays(msToLocalDate(previous,zone),msToLocalDate(current,zone));
}
