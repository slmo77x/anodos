import {useAuth} from '../providers/AuthProvider';
import React, { useEffect, useState } from 'react';
import { AppState, Alert, Linking, StyleSheet, Text, View } from 'react-native';
import { Clock3, ExternalLink } from 'lucide-react-native';
import { SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { getContestTiming, type PublicContest } from '@anodos/contest-intel';
import { useI18n } from '../providers/I18nProvider';
import { useTheme } from '../providers/ThemeProvider';
import { ActionButton, SurfaceCard } from './UiPrimitives';

function Countdown({contest,change}:{contest: PublicContest;change:(phase:ReturnType<typeof getContestTiming>)=>void}) {
  const {t,rtlText}=useI18n();
  const {theme}=useTheme();
  const [now,setNow]=useState(Date.now);
  const timing=getContestTiming(contest,now);
  useEffect(()=>{
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: typeof timing | undefined;
    const tick=()=>{
      clearTimeout(timer);
      const at=Date.now();
      const phase=getContestTiming(contest,at);
      setNow(at);
      if(last!==phase){last=phase; change(phase)}
      if(phase!=='after') timer=setTimeout(tick,1000-at%1000);
    };
    tick();
    const listener=AppState.addEventListener('change',state=>{if(state==='active')tick();else clearTimeout(timer)});
    return ()=>{clearTimeout(timer);listener.remove()};
  },[contest.id,contest.phase,contest.startMs,contest.endMs,change]);
  const left=Math.max(0,Math.ceil(((timing==='live'?contest.endMs:contest.startMs)-now)/1000));
  const clock=[Math.floor(left/3600),Math.floor(left/60)%60,left%60].map(n=>String(n).padStart(2,'0')).join(':');
  return <Text testID="contest-clock" style={[TYPOGRAPHY.h3,{color:theme.colors.textPrimary,fontVariant:['tabular-nums']},rtlText]}>
    {timing==='after'? (contest.phase==='FINISHED'?t('spectrum.reviewAvailable'):t('spectrum.resultsPending')):
      t(timing==='live'?'spectrum.endsIn':'spectrum.startsIn',{time:'\u2066'+clock+'\u2069'})}
  </Text>;
}

export function ContestScheduleCard({ contest, onAnalysis }: { contest: PublicContest; onAnalysis?: () => void }) {
  const { theme, scheduleStale } = useTheme();
  const { rtlRow, rtlText, locale, t } = useI18n();
  const [timing,setTiming]=useState(()=>getContestTiming(contest,Date.now()));
  const duration = (minutes: number) => minutes >= 1440
    ? t('spectrum.timeDays', { days: Math.floor(minutes/1440), hours: Math.floor(minutes/60)%24, minutes: minutes%60 })
    : minutes >= 60 ? t('spectrum.timeHours', { hours: Math.floor(minutes/60), minutes: minutes%60 })
    : t('spectrum.timeMinutes', { minutes });
  const {timezone}=useAuth();
  const startText = new Intl.DateTimeFormat(locale, { timeZone:timezone,
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(contest.startMs);
  const { colors } = theme;

  return (
    <SurfaceCard variant="hero">
      <View testID="public-contest-schedule" style={styles.content}>
        <View style={[styles.status, rtlRow]}>
          <Clock3 size={15} color={colors.brandPrimary} />
          <Text style={[TYPOGRAPHY.caption, { color: colors.brandPrimary }, rtlText]}>
            {t(`spectrum.${timing}`)}
          </Text>
        </View>
        <Text accessibilityRole="header" style={[TYPOGRAPHY.h2, { color: colors.textPrimary }, rtlText]}>
          {contest.name}
        </Text>
        <Text style={[TYPOGRAPHY.caption, { color: colors.textSecondary }, rtlText]}>
          {t('spectrum.scheduledAt', { date: startText, duration: duration(Math.round((contest.endMs - contest.startMs) / 60_000)) })}
        </Text>
        <Countdown contest={contest} change={setTiming} />
        {timing === 'upcoming' ? <Text style={[TYPOGRAPHY.caption, { color: colors.textSecondary }, rtlText]}>
          {t('spectrum.registrationSource')}
        </Text> : null}
        {scheduleStale ? <Text style={[TYPOGRAPHY.micro, { color: colors.textMuted }, rtlText]}>
          {t('spectrum.savedSchedule')}
        </Text> : null}
        <View style={[styles.actions, rtlRow]}>
          <ActionButton label={t('spectrum.officialContest')} wrapLabel
            onPress={() => { void Linking.openURL(`https://codeforces.com/contest/${contest.id}`).catch(()=>Alert.alert(t('common.errorGeneric'))); }}
            variant="secondary" icon={<ExternalLink size={15} color={colors.accentAzure} />} />
          {timing === 'after' && onAnalysis ? (
            <ActionButton label={t('home.inspectContest')} wrapLabel onPress={onAnalysis} variant="ghost" />
          ) : null}
        </View>
      </View>
    </SurfaceCard>
  );
}

const styles = StyleSheet.create({
  content: { gap: SPACING.sm },
  status: { gap: SPACING.xs, alignItems: 'center' },
  actions: { gap: SPACING.sm, flexWrap: 'wrap', marginTop: SPACING.xs },
});
