import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { keepLocalSnapshot } from '../src/lib/local-query-placeholder';
import { Calendar as CalendarIcon, Flame, Trophy } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type { AscentPathVisualization, CalendarAnalytics } from '@anodos/analytics';
import type { DataFreshnessMeta } from '@anodos/shared';
import { useTheme } from '../src/providers/ThemeProvider';
import { useI18n } from '../src/providers/I18nProvider';
import { useAuth } from '../src/providers/AuthProvider';
import { useLocalCore } from '../src/providers/LocalCoreProvider';
import { loadLocalCalendar } from '../src/local/local-queries';
import { triggerSelectionHaptic } from '../src/lib/haptics';
import {
  DashboardSkeleton,
  ScreenHeader,
  SegmentedControl,
  SectionHeader,
  StatTile,
  SurfaceCard,
} from '../src/components/UiPrimitives';
import { ActivityHeatmap } from '../src/components/charts/ActivityHeatmap';
import { AscentPathChart } from '../src/components/charts/AscentPathChart';
import { DailyActivitySheet } from '../src/components/DailyActivitySheet';

type CalendarView = 'daily' | 'weekly' | 'monthly' | 'yearly';

interface CalendarResponse {
  handle: string;
  calendar: CalendarAnalytics;
  ascentPath: AscentPathVisualization;
  freshness: DataFreshnessMeta;
}

export default function FullCalendarScreen() {
  const { theme } = useTheme();
  const { t, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const { activeHandle, timezone } = useAuth();
  const { repo, syncService, cfDataRevision } = useLocalCore();
  const router = useRouter();
  const [viewMode, setViewMode] = useState<CalendarView>('monthly');
  const [activeDay, setActiveDay] = useState<string | null>(null);

  const query = useQuery<CalendarResponse>({
    queryKey: ['calendar-local', activeHandle, timezone, cfDataRevision],
    enabled: Boolean(activeHandle && repo && syncService),
    placeholderData: keepLocalSnapshot(activeHandle, timezone),
    queryFn: () => loadLocalCalendar(repo!, syncService!, activeHandle!, timezone),
  });

  const cal = query.data?.calendar;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader
          title={t('calendar.title')}
          subtitle={`${activeHandle ?? ''} · ${cal?.timezone ?? timezone}`}
          onBack={() => router.back()}
        />

        <SegmentedControl<CalendarView>
          value={viewMode}
          onChange={setViewMode}
          options={[
            { key: 'daily', label: t('calendar.daily') },
            { key: 'weekly', label: t('calendar.weekly') },
            { key: 'monthly', label: t('calendar.monthly') },
            { key: 'yearly', label: t('calendar.yearly') },
          ]}
        />

        {query.isLoading && !cal ? <DashboardSkeleton /> : null}

        {cal && query.data ? (
          <>
            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('home.currentStreak')}
                value={t('common.daysShort', { n: formatNumber(cal.currentStreak) })}
                accentColor={theme.colors.brandSecondary}
              />
              <StatTile
                label={t('analytics.longestStreak')}
                value={t('common.daysShort', { n: formatNumber(cal.longestStreak) })}
                accentColor={theme.colors.brandPrimary}
              />
              <StatTile
                label={t('analytics.activeDaysTotal')}
                value={formatNumber(cal.activeDaysTotal)}
                accentColor={theme.colors.accentCyan}
              />
            </View>

            {viewMode === 'daily' ? (
              <SurfaceCard>
                <SectionHeader title={t('calendar.recent14Days')} />
                <View style={styles.listGap}>
                  {cal.yearlyHeatmap
                    .slice(-14)
                    .reverse()
                    .map((day) => (
                      <Pressable
                        key={day.localDate}
                        accessibilityRole="button"
                        onPress={() => {
                          triggerSelectionHaptic();
                          setActiveDay(day.localDate);
                        }}
                        style={({ pressed }) => [
                          styles.dayRow,
                          rtlRow,
                          {
                            backgroundColor: theme.colors.surfaceElevated,
                            borderColor: theme.colors.border,
                            opacity: pressed ? 0.78 : 1,
                          },
                        ]}
                      >
                        <View style={[rtlRow, { alignItems: 'center', gap: 9 }]}>
                          <View
                            style={[
                              styles.dot,
                              { backgroundColor: theme.colors.heatmap[day.intensityLevel] },
                            ]}
                          />
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }]}>
                            {day.localDate}
                          </Text>
                        </View>
                        <Text style={[styles.rowSub, { color: theme.colors.textSecondary }]}>
                          {t('common.solvedCount', { n: formatNumber(day.uniqueSolvedCount) })} ·{' '}
                          {t('common.subsCount', { n: formatNumber(day.submissionsCount) })}
                          {day.avgDifficulty ? ` · ${t('analytics.avgPrefix', { avg: day.avgDifficulty })}` : ''}
                        </Text>
                      </Pressable>
                    ))}
                </View>
              </SurfaceCard>
            ) : null}

            {viewMode === 'weekly' ? (
              <SurfaceCard>
                <SectionHeader title={t('calendar.weeklyTrend')} />
                <View style={styles.listGap}>
                  {[...cal.weeklyTrend].reverse().map((wk) => (
                    <View key={wk.weekStart} style={[styles.trendRow, rtlRow]}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary, width: 92 }, rtlText]}>
                        {wk.weekStart}
                      </Text>
                      <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceSubtle, flex: 1 }]}>
                        <View
                          style={[
                            styles.barFill,
                            {
                              width: `${Math.min(100, (wk.uniqueSolved / 20) * 100)}%`,
                              backgroundColor: theme.colors.brandPrimary,
                            },
                          ]}
                        />
                      </View>
                      <Text
                        style={[
                          styles.rowSub,
                          { color: theme.colors.textSecondary, width: 82, textAlign: isRTL ? 'left' : 'right' },
                        ]}
                      >
                        {formatNumber(wk.uniqueSolved)} ({t('common.daysShort', { n: wk.activeDays })})
                      </Text>
                    </View>
                  ))}
                </View>
              </SurfaceCard>
            ) : null}

            {viewMode === 'monthly' ? (
              <SurfaceCard>
                <SectionHeader title={t('calendar.monthlyComparisons')} />
                <View style={[styles.tileRow, rtlRow]}>
                  <StatTile
                    label={t('calendar.thisMonth')}
                    value={formatNumber(cal.solvedThisMonth)}
                    accentColor={theme.colors.brandPrimary}
                  />
                  <StatTile label={t('calendar.lastMonth')} value={formatNumber(cal.solvedLastMonth)} />
                  <StatTile
                    label={t('calendar.delta')}
                    value={
                      cal.monthlyComparisonDelta >= 0
                        ? `\u2066+${cal.monthlyComparisonDelta}\u2069`
                        : `\u2066${cal.monthlyComparisonDelta}\u2069`
                    }
                    accentColor={cal.monthlyComparisonDelta >= 0 ? theme.colors.success : theme.colors.danger}
                  />
                </View>
                <View style={styles.listGap}>
                  {[...cal.monthlyTrend].reverse().slice(0, 6).map((m) => (
                    <View
                      key={m.month}
                      style={[
                        styles.dayRow,
                        rtlRow,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }]}>{`\u2066${m.month}\u2069`}</Text>
                      <Text style={[styles.rowSub, { color: theme.colors.textSecondary }]}>
                        {t('calendar.monthRowMeta', {
                          solved: formatNumber(m.uniqueSolved),
                          days: formatNumber(m.activeDays),
                          contests: formatNumber(m.contests),
                        })}
                      </Text>
                    </View>
                  ))}
                </View>
              </SurfaceCard>
            ) : null}

            {viewMode === 'yearly' ? (
              <SurfaceCard>
                <SectionHeader title={t('calendar.yearlyHeatmap')} />
                <ActivityHeatmap
                  cells={cal.yearlyHeatmap}
                  weeksToShow={52}
                  onSelectDay={(cell) => setActiveDay(cell.localDate)}
                />
              </SurfaceCard>
            ) : null}

            {/* Personal Milestones */}
            <SurfaceCard variant="elevated">
              <SectionHeader title={t('calendar.milestones')} />
              <View style={styles.listGap}>
                <View style={[styles.milestoneRow, rtlRow]}>
                  <View style={[styles.mileIcon, { backgroundColor: theme.colors.accentGoldMuted }]}>
                    <Flame size={15} color={theme.colors.brandSecondary} />
                  </View>
                  <Text style={[styles.rowSub, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                    {t('calendar.longestStreakLine', { days: formatNumber(cal.longestStreak) })}
                    {cal.longestStreakStart
                      ? ` (\u2066${cal.longestStreakStart} → ${cal.longestStreakEnd}\u2069)`
                      : ''}
                  </Text>
                </View>
                <View style={[styles.milestoneRow, rtlRow]}>
                  <View style={[styles.mileIcon, { backgroundColor: theme.colors.accentPrimaryMuted }]}>
                    <Trophy size={15} color={theme.colors.brandPrimary} />
                  </View>
                  <Text style={[styles.rowSub, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                    {cal.bestDay
                      ? t('calendar.peakDayLine', {
                          count: formatNumber(cal.bestDay.uniqueSolvedCount),
                          date: `\u2066${cal.bestDay.localDate}\u2069`,
                        })
                      : t('calendar.peakDayEmpty')}
                  </Text>
                </View>
                <View style={[styles.milestoneRow, rtlRow]}>
                  <View style={[styles.mileIcon, { backgroundColor: theme.colors.accentPrimaryMuted }]}>
                    <CalendarIcon size={15} color={theme.colors.accentCyan} />
                  </View>
                  <Text style={[styles.rowSub, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                    {t('calendar.firstSolveLine', {
                      date: cal.firstSolveDate ? `\u2066${cal.firstSolveDate}\u2069` : '—',
                    })}
                  </Text>
                </View>
              </View>
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader title={t('analytics.ascentPath')} />
              <AscentPathChart ascent={query.data.ascentPath} />
            </SurfaceCard>
          </>
        ) : null}
      </ScrollView>

      <DailyActivitySheet
        handle={activeHandle}
        localDate={activeDay}
        timezone={timezone}
        onClose={() => setActiveDay(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  tileRow: { gap: SPACING.sm },
  listGap: { gap: SPACING.sm },
  dayRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  dot: { width: 10, height: 10, borderRadius: 3 },
  rowTitle: { ...TYPOGRAPHY.caption, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rowSub: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  trendRow: { alignItems: 'center', gap: SPACING.sm },
  barTrack: { height: 8, borderRadius: RADII.pill, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: RADII.pill },
  milestoneRow: { alignItems: 'center', gap: SPACING.sm },
  mileIcon: {
    width: 32,
    height: 32,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
