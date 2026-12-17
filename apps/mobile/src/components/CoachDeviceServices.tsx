import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {sessionNow} from '../lib/session-clock';
import { usePathname, router, useRootNavigationState, type Href } from 'expo-router';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getRankByRating, rankProgress, addCalendarDays, diffCalendarDays, getTodayLocalDate, getWeekStartMonday, unixSecondsToLocalDate } from '@anodos/shared';
import { androidDevice } from '../lib/android-device';
import { alertPrefix, alertStateKey, ensureCoachChannels, readCoachAlertPreferences, updateCoachLastVisit, watchCoachAlertPreferences } from '../lib/coach-alerts';
import { DAY, HOUR, planCoachAlerts, type CoachAlert } from '../lib/coach-alert-rules';
import { ALERT_MESSAGES, composeCoachAlert } from '../lib/coach-alert-messages';
import { scheduleAfterIdle } from '../lib/schedule-idle';
import { useAuth } from '../providers/AuthProvider';
import { useI18n } from '../providers/I18nProvider';
import { useLocalCore } from '../providers/LocalCoreProvider';
import { useTheme } from '../providers/ThemeProvider';

interface State {
  account: string | null;
  contestIds?: number[];
  lastSolve?: number;
  latestRating?: number;
  awardIds?: string[];
  events: CoachAlert[];
  planned: Record<string, { at: number; until: number; signature: string }>;
  sequences: Partial<Record<CoachAlert['kind'],number>>;
}

const freshState = (account: string | null): State => ({ account, events:[], planned:{}, sequences:{} });
const event = (kind: CoachAlert['kind'], key: string, now: number, path: string, detail?: string): CoachAlert =>
  ({ kind, key, at:now+5000, until:now+8*HOUR, path, detail });
const motivational = new Set(['training','streak','absence','month','return']);
const safeRoute = /^\/(train|analytics|achievements(\?award=[a-z0-9_]+)?|contest\/\d+)$/;

export function CoachDeviceServices() {
  const navigationKey = useRootNavigationState()?.key;
  const { activeHandle, timezone, isReady } = useAuth();
  const { repo, cfDataRevision, trainingRevision, preferences } = useLocalCore();
  // Only the visible session owns a ticking clock. Reconcile other deadlines on
  // navigation, foreground or the earliest outstanding deadline, without polling.
  const path=usePathname();
  const client=useQueryClient();
  useEffect(()=>{
    if(!repo || !activeHandle || !isReady) return;
    let cancelled=false;
    let alarm:ReturnType<typeof setTimeout>|undefined;
    let generation=0;
    async function reconcile() {
      clearTimeout(alarm);
      const token=++generation;
      const sessions=await repo!.runningPracticeSessions(activeHandle!);
      let next=Infinity;
      for(const item of sessions) {
        if(cancelled || token!==generation) return;
        if(path==='/practice/'+item.id)continue;
        const deadline=item.startedAtMs+item.totalPausedMs+item.targetDurationSec*1000;
        if(deadline>sessionNow()) {next=Math.min(next,deadline);continue}
        const updated=await repo!.updatePracticeSession(item.id,'sync',{nowMs:sessionNow()});
        if(updated && !cancelled) {
          client.setQueryData(['practice-session-local',item.id],{session:updated});
          void client.invalidateQueries({queryKey:['training-sessions-local',activeHandle]});
        }
      }
      if(!cancelled && token===generation && Number.isFinite(next))
        alarm=setTimeout(check,Math.max(1,Math.min(2147483647,next-sessionNow())));
    }
    const check=()=>{void reconcile().catch(()=>{})};
    check();
    const sub=AppState.addEventListener('change',s=>{if(s==='active') check()});
    return ()=>{cancelled=true;clearTimeout(alarm);sub.remove()};
  },[repo,activeHandle,isReady,path,client,trainingRevision]);
  const { locale } = useI18n();
  const { upcomingContests, scheduleStale } = useTheme();
  const [revision, setRevision] = useState(0);
  const visitRef = useRef(Date.now());
  const queue = useRef(Promise.resolve());
  const lastRoute = useRef('');
  const channelsLocale = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (Platform.OS !== 'android' || !navigationKey) return;
    const watch = watchCoachAlertPreferences(() => setRevision(x => x+1));
    const app = AppState.addEventListener('change', next => {
      if (next === 'active' || next === 'background') {
        visitRef.current = updateCoachLastVisit(visitRef.current,Date.now());
        setRevision(x => x+1);
      }
    });
    const route = (response: Notifications.NotificationResponse | null) => {
      const path = response?.notification.request.content.data?.path;
      const id = response?.notification.request.identifier;
      if (typeof path === 'string' && safeRoute.test(path) && id?.startsWith(alertPrefix) && lastRoute.current !== id) {
        lastRoute.current = id;
        router.push(path as Href);
        void Notifications.clearLastNotificationResponseAsync().catch(() => {});
      }
    };
    const listener = Notifications.addNotificationResponseReceivedListener(route);
    void Notifications.getLastNotificationResponseAsync().then(route).catch(() => {});
    return () => { watch(); app.remove(); listener.remove(); };
  }, [navigationKey]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !repo || !isReady) return;
    let obsolete = false;
    const task = scheduleAfterIdle(() => {
      queue.current = queue.current.catch(() => {}).then(async () => {
        if (obsolete) return;
        const now = Date.now();
        const today = getTodayLocalDate(timezone,now);
        const week = getWeekStartMonday(today);
        const cutoff = addCalendarDays(today,-35);
        const [prefs, stored, boundWidgets] = await Promise.all([
          readCoachAlertPreferences(), AsyncStorage.getItem(alertStateKey),
          androidDevice?.hasWidgets?.() ?? false,
        ]);
        if(obsolete) return;
        if(!activeHandle || !boundWidgets) await androidDevice?.setWidget(JSON.stringify({locale,hasAccount:Boolean(activeHandle)})).catch(()=>{});
        if(!prefs.enabled && !stored && !boundWidgets) return;
        const enabled = Boolean(activeHandle) && prefs.enabled && (await Notifications.getPermissionsAsync()).granted;
        const needsActivity = (enabled || boundWidgets) ? activeHandle : null;
        const [sync, solved, profile, goal] = await Promise.all([
          needsActivity ? repo.getSyncState(needsActivity) : null,
          needsActivity ? repo.getSolvedProblems(needsActivity) : [],
          boundWidgets && activeHandle ? repo.getCfProfile(activeHandle) : null,
          boundWidgets && activeHandle ? repo.getGoal(activeHandle) : null,
        ]);
        if (obsolete) return;
        const reliable = Boolean(sync?.backfillComplete && sync.lastSource === 'direct' && !sync.lastError);
        const dates = new Set<string>();
        const counts:Record<string,number>={};
        let lastSolve: number | undefined;
        let solvedWeek = 0;
        for (const problem of solved) {
          const day = unixSecondsToLocalDate(problem.firstAcceptedAt,timezone);
          if (problem.firstAcceptedAt*1000>now) continue;
          dates.add(day);
          if (day>=cutoff) counts[day]=(counts[day]??0)+1;
          if (day >= week && day <= today) solvedWeek++;
          lastSolve = Math.max(lastSolve ?? 0,problem.firstAcceptedAt*1000);
        }
        const active = dates.has(today);
        let current = 0;
        let best = 0;
        let currentDay = active ? today : addCalendarDays(today,-1);
        while (dates.has(currentDay)) { current++; currentDay = addCalendarDays(currentDay,-1); }
        let previousDay: string | undefined;
        let chain = 0;
        for (const day of [...dates].sort()) {
          chain = previousDay && diffCalendarDays(previousDay,day) === 1 ? chain+1 : 1;
          best = Math.max(best,chain);
          previousDay = day;
        }
        const rank=getRankByRating(profile?.rating);
        const progress=rankProgress(profile?.rating);
        if (boundWidgets && activeHandle) await androidDevice?.setWidget(JSON.stringify({
          hasAccount:true,deviceZone:preferences?.timezone==='device',counts,
          rating:profile?.rating??0,rank:locale==='ar'?rank.labelAr:rank.label,
          next:progress?.next.minRating??0,fraction:progress?.fraction??0,target:goal?.weeklySolveTarget??0,
          locale, timezone, current, best, today, scheme: Linking.createURL('/').split(':')[0],
          confirmed: Boolean(sync?.backfillComplete), cached:!reliable, updatedAt: sync?.submissionsSyncedAtMs ?? 0,
          days: [...dates].filter(day => day >= cutoff).sort(),
        })).catch(()=>{});
        if (obsolete) return;
        const scheduled = await Notifications.getAllScheduledNotificationsAsync();
        const owns = scheduled.filter(item => item.identifier.startsWith(alertPrefix));
        let prior=freshState(activeHandle);
        if(stored)try{
          const parsed=JSON.parse(stored);
          if(parsed?.planned && parsed?.sequences && Array.isArray(parsed.events)) prior=parsed;
        }catch{ /* Reconcile pending notifications from the device below. */ }
        const state = prior.account === activeHandle ? prior : freshState(activeHandle);
        const changed = state.account !== prior.account;
        if (!enabled || changed) await Promise.all(owns.map(item => Notifications.cancelScheduledNotificationAsync(item.identifier)));
        if (!enabled || obsolete) {
          if (stored) await AsyncStorage.setItem(alertStateKey,JSON.stringify({ ...state, planned:{}, events:[] }));
          return;
        }
        if (channelsLocale.current !== locale) { await ensureCoachChannels(locale); channelsLocale.current = locale; }
        state.events = state.events.filter(item => item.until > now && (item.kind==='achievement' ? prefs.achievements :
          item.kind==='return' ? prefs.training : prefs.results));
        let weeklyDetail: string | undefined;
        if (activeHandle && reliable) {
          const [ratings, awards] = await Promise.all([
            prefs.results || prefs.weekly ? repo.getRatingHistory(activeHandle) : [],
            prefs.achievements || prefs.weekly ? repo.listLocalNotifications(activeHandle,20) : null,
          ]);
          const latest = [...ratings].sort((a,b) => a.ratingUpdateTimeSeconds-b.ratingUpdateTimeSeconds).at(-1);
          if (prefs.results && latest && state.latestRating && latest.ratingUpdateTimeSeconds > state.latestRating &&
              now-latest.ratingUpdateTimeSeconds*1000 < DAY) {
            const peak = Math.max(...ratings.filter(r => r.contestId !== latest.contestId).map(r => r.newRating),latest.oldRating);
            const record = latest.newRating > peak;
            state.events.push(event(record ? 'record' : 'result','result:'+latest.contestId,now,
              '/contest/'+latest.contestId,latest.contestName+' · ⁦'+latest.oldRating+' → '+latest.newRating+'⁩'));
          }
          if (latest) state.latestRating = Math.max(state.latestRating ?? 0,latest.ratingUpdateTimeSeconds);
          const recent = awards?.items.filter(item => item.type === 'achievement_unlocked') ?? [];
          const newAwards = recent.filter(item => state.awardIds && !state.awardIds.includes(item.id) &&
            now-Date.parse(item.createdAt) < DAY);
          if (prefs.achievements && newAwards.length) {
            const latestAward = newAwards[0]!;
            const code = latestAward.data.achievementCode;
            const path = typeof code === 'string' && /^[a-z0-9_]+$/.test(code) ? '/achievements?award='+code : '/achievements';
            const detail = locale === 'ar' ? latestAward.achievementAr?.title : latestAward.title;
            const newDetail = newAwards.length > 1
              ? (locale === 'ar' ? 'أوسمة جديدة: ' : 'New achievements: ')+newAwards.length : detail;
            const record = state.events.find(item => item.kind === 'record' && now+5000 === item.at);
            if (record) record.detail = [record.detail,newDetail].filter(Boolean).join(' · ');
            else state.events.push(event('achievement','award:'+latestAward.id,now,path,newDetail));
          }
          if (awards) state.awardIds = recent.map(item => item.id);
          if (prefs.weekly) {
            const inWeek = (time: number) => unixSecondsToLocalDate(time,timezone) >= week;
            const delta = ratings.filter(row => inWeek(row.ratingUpdateTimeSeconds)).reduce((sum,row) => sum+row.newRating-row.oldRating,0);
            const activeDays = [...dates].filter(day => day >= week && day <= today).length;
            weeklyDetail = locale === 'ar'
              ? 'عدد المسائل المحلولة هذا الأسبوع '+solvedWeek+' · أيام التدريب '+activeDays+' · تغيّر التقييم ⁦'+delta+'⁩'
              : solvedWeek+' solved this week · '+activeDays+' active days · rating change '+delta;
          }
          if (lastSolve && state.lastSolve && lastSolve-state.lastSolve >= 3*DAY && now-lastSolve < DAY && prefs.training) {
            state.events.push(event('return','return:'+lastSolve,now,'/train'));
          }
          state.lastSolve = lastSolve ?? state.lastSolve;
        }
        const alerts = planCoachAlerts({
          now, zone:timezone, locale, prefs, lastOpen:visitRef.current, lastSolve, currentStreak:current,
          solvedToday:active, solvedWeek, weeklyDetail, upcoming:upcomingContests, contestsFresh:!scheduleStale,
          newContestIds:new Set(), events:state.events,
          freshThrough:reliable ? (sync?.submissionsSyncedAtMs ?? 0)+24*HOUR : 0,
        });
        if (obsolete) return;
        const desired = new Map(alerts.map(item => [alertPrefix+item.key,item]));
        const pending = new Set((changed ? [] : owns).map(item => item.identifier));
        for (const id of pending) if (!desired.has(id)) await Notifications.cancelScheduledNotificationAsync(id);
        for (const [id,item] of desired) {
          if (obsolete) return;
          const signature = JSON.stringify([locale,prefs.privateDetails,item.detail,item.path,item.until,timezone,4]);
          const old = state.planned[id];
          if (old && !pending.has(id) && old.at <= now) continue;
          if (old?.signature === signature && pending.has(id) && (item.at === old.at || old.at < now+10_000)) continue;
          if (pending.has(id)) await Notifications.cancelScheduledNotificationAsync(id);
          const channel = motivational.has(item.kind) ? 'training' : item.kind === 'achievement' ? 'achievements' :
            item.kind === 'contest' || item.kind === 'announcement' ? 'contests' : 'results';
          const sequence = (state.sequences[item.kind] ?? 0)+1;
          const message = composeCoachAlert(item,locale,prefs.privateDetails,sequence+(item.variation ?? 0));
          await Notifications.scheduleNotificationAsync({
            identifier:id, content:{ ...message, data:{ path:item.path }, sound:'default' },
            trigger:{ type:Notifications.SchedulableTriggerInputTypes.DATE, date:item.at, channelId:alertPrefix+channel },
          });
          state.planned[id] = {at:item.at,until:item.until,signature};
          state.sequences[item.kind] = sequence % ALERT_MESSAGES[item.kind].length;
        }
        for (const [id,record] of Object.entries(state.planned)) if (record.until < now-30*DAY) delete state.planned[id];
        await AsyncStorage.setItem(alertStateKey,JSON.stringify(state));
      }).catch(() => {});
    },1500);
    return () => { obsolete = true; task.cancel(); };
  }, [activeHandle,timezone,preferences?.timezone,repo,isReady,locale,cfDataRevision,trainingRevision,revision,scheduleStale,upcomingContests]);
  return null;
}
