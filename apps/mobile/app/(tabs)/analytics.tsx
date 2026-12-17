import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { keepLocalSnapshot } from '../../src/lib/local-query-placeholder';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type {
  AnalyticsTimeRange,
  AscentPathVisualization,
  DailyActivityCell,
  ProblemAnalytics,
  RatingAnalytics,
  TopicAnalytics,
} from '@anodos/analytics';
import type { DifficultyBucketProblemItem, TopicDetailSnapshot } from '@anodos/local-core';
import type { DataFreshnessMeta } from '@anodos/shared';
import { localizeTopicTag } from '@anodos/training';
import { SkillConstellation } from '../../src/components/charts/SkillConstellation';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { useNetworkStatus } from '../../src/hooks/useNetworkStatus';
import { loadLocalFullAnalytics } from '../../src/local/local-queries';
import { createAndSaveFocusedTrainingPlan } from '../../src/local/focused-training';
import { localizeVerdict } from '../../src/i18n/translations';
import { triggerSelectionHaptic } from '../../src/lib/haptics';
import {
  ActionButton,
  DashboardSkeleton,
  EmptyState,
  ErrorBanner,
  FreshnessBanner,
  PillBadge,
  SectionHeader,
  SegmentedControl,
  StatTile,
  SurfaceCard,
  ToastBanner,
} from '../../src/components/UiPrimitives';
import { RatingChart } from '../../src/components/charts/RatingChart';
import { DifficultyBarChart } from '../../src/components/charts/DifficultyBarChart';
import { ActivityHeatmap } from '../../src/components/charts/ActivityHeatmap';
import { AscentPathChart } from '../../src/components/charts/AscentPathChart';
import { DetailSheet } from '../../src/components/DetailSheet';
import { DailyActivitySheet } from '../../src/components/DailyActivitySheet';

type AnalyticsTab = 'rating' | 'problems' | 'topics' | 'calendar';
type BucketStatusFilter = 'all' | 'solved' | 'attempted' | 'unsolved';

interface FullAnalyticsPayload {
  rating: RatingAnalytics;
  problems: ProblemAnalytics;
  topics: TopicAnalytics;
  calendar: {
    timezone: string;
    currentStreak: number;
    longestStreak: number;
    activeDaysTotal: number;
    activeDaysLast30: number;
    solvedThisMonth: number;
    solvedLastMonth: number;
    monthlyComparisonDelta: number;
    yearlyHeatmap: DailyActivityCell[];
  };
  ascentPath: AscentPathVisualization;
  freshness: DataFreshnessMeta;
}

export default function AnalyticsScreen() {
  const { theme } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const { activeHandle, timezone } = useAuth();
  const {
    repo,
    syncService,
    contestStore,
    syncHandleNow,
    cfDataRevision,
    isBackgroundSyncing,
    bumpTrainingRevision,
  } = useLocalCore();
  const { isOffline } = useNetworkStatus();
  const router = useRouter();
  const qc = useQueryClient();
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const [tab, setTab] = useState<AnalyticsTab>('rating');
  const [range, setRange] = useState<AnalyticsTimeRange>('ALL');
  const [activeBucket, setActiveBucket] = useState<number | null>(null);
  const [bucketFilter, setBucketFilter] = useState<BucketStatusFilter>('all');
  const [activeTopic, setActiveTopic] = useState<string | null>(null);
  const [activeDay, setActiveDay] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const query = useQuery<FullAnalyticsPayload>({
    queryKey: ['analytics-local', activeHandle, range, timezone, cfDataRevision],
    enabled: Boolean(activeHandle && repo && syncService),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: () => loadLocalFullAnalytics(repo!, syncService!, activeHandle!, timezone, range),
  });

  const bucketQuery = useQuery<DifficultyBucketProblemItem[]>({
    queryKey: ['bucket-problems-local', activeHandle, activeBucket, cfDataRevision],
    enabled: Boolean(activeHandle && repo && activeBucket !== null),
    queryFn: () => repo!.getProblemsByDifficultyBucket(activeHandle!, activeBucket!, 60),
  });

  const topicQuery = useQuery<TopicDetailSnapshot>({
    queryKey: ['topic-detail-local', activeHandle, activeTopic, cfDataRevision],
    enabled: Boolean(activeHandle && repo && activeTopic !== null),
    queryFn: () => repo!.getTopicDetail(activeHandle!, activeTopic!),
  });

  const focusedPlanMutation = useMutation({
    mutationFn: async (tag: string) => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      return createAndSaveFocusedTrainingPlan({
        repo,
        contestStore,
        handle: activeHandle,
        topic: tag,
        timezone,
        locale,
      });
    },
    onSuccess: (_plan, tag) => {
      setActiveTopic(null);
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-plan-local'] });
      qc.invalidateQueries({ queryKey: ['dashboard-local'] });
      setToast(t('charts.focusedPlanCreated', { topic: localizeTopicTag(tag, locale) }));
      router.push('/(tabs)/train');
    },
  });

  const handleRefresh = async () => {
    if (activeHandle) {
      await syncHandleNow(activeHandle, true).catch(() => {});
    }
    await query.refetch();
  };

  const data = query.data;
  const rangeLabels: Record<AnalyticsTimeRange, string> = {
    '3M': t('analytics.range3M'),
    '6M': t('analytics.range6M'),
    '1Y': t('analytics.range1Y'),
    ALL: t('analytics.rangeALL'),
  };

  const filteredBucketProblems = useMemo(() => {
    const list = bucketQuery.data ?? [];
    if (bucketFilter === 'all') return list;
    return list.filter((item) => item.status === bucketFilter);
  }, [bucketQuery.data, bucketFilter]);

  const getVerdictColor = (verdict: string) => {
    if (verdict === 'OK') return theme.colors.verdictAc;
    if (verdict === 'WRONG_ANSWER') return theme.colors.verdictWa;
    if (verdict === 'TIME_LIMIT_EXCEEDED') return theme.colors.verdictTle;
    if (verdict === 'MEMORY_LIMIT_EXCEEDED') return theme.colors.verdictMle;
    if (verdict === 'RUNTIME_ERROR') return theme.colors.verdictRe;
    if (verdict === 'COMPILATION_ERROR') return theme.colors.verdictCe;
    return theme.colors.verdictPending;
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => {
              void handleRefresh();
            }}
            tintColor={theme.colors.brandPrimary}
          />
        }
      >
        <Text style={[styles.title, { color: theme.colors.textPrimary }, rtlText]}>
          {t('analytics.title')}
        </Text>

        <SegmentedControl<AnalyticsTab>
          value={tab}
          onChange={setTab}
          options={[
            { key: 'rating', label: t('analytics.overview') },
            { key: 'problems', label: t('analytics.problems') },
            { key: 'topics', label: t('analytics.topics') },
            { key: 'calendar', label: t('analytics.calendar') },
          ]}
        />

        {toast ? <ToastBanner message={toast} tone="success" onDismiss={() => setToast(null)} /> : null}

        <FreshnessBanner
          freshness={data?.freshness}
          isOffline={isOffline}
          refreshing={query.isRefetching || isBackgroundSyncing}
          onRefresh={() => {
            void handleRefresh();
          }}
        />

        {query.isLoading && !data ? <DashboardSkeleton /> : null}

        {query.isError && !data ? (
          <ErrorBanner
            message={t('common.errorGeneric')}
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {/* TAB 1: RATING & CONTESTS */}
        {data && tab === 'rating' ? (
          <>
            <View style={[styles.rangeRow, rtlRow]}>
              {(['3M', '6M', '1Y', 'ALL'] as AnalyticsTimeRange[]).map((r) => {
                const active = r === range;
                return (
                  <Pressable
                    key={r}
                    onPress={() => {
                      setRange(r);
                      triggerSelectionHaptic();
                    }}
                    style={[
                      styles.rangeChip,
                      {
                        backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surface,
                        borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? theme.colors.textOnAccent : theme.colors.textSecondary,
                        fontSize: 12,
                        fontWeight: '700',
                      }}
                    >
                      {rangeLabels[r]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <SurfaceCard variant="hero">
              <SectionHeader title={t('home.ratingEvolution')} />
              <RatingChart
                data={data.rating.history}
                height={210}
                onOpenContest={(cid) => router.push(`/contest/${cid}` as never)}
              />
              <View style={[styles.tileRow, rtlRow]}>
                <StatTile
                  label={t('analytics.contestsPlayed')}
                  value={formatNumber(data.rating.contestsParticipated)}
                />
                <StatTile
                  label={t('analytics.bestRank')}
                  value={data.rating.bestContestRank ? `#${formatNumber(data.rating.bestContestRank)}` : '—'}
                  accentColor={theme.colors.brandSecondary}
                />
                <StatTile
                  label={t('analytics.bestSurge')}
                  value={data.rating.biggestGain ? `\u2066+${data.rating.biggestGain.delta}\u2069` : '—'}
                  accentColor={theme.colors.success}
                />
              </View>
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader
                title={t('analytics.contestHistory')}
                actionLabel={t('tabs.contests')}
                onAction={() => router.push('/(tabs)/contests')}
              />
              {data.rating.history.length === 0 ? (
                <EmptyState
                  icon={<Trophy size={22} color={theme.colors.brandSecondary} />}
                  title={t('analytics.noContestsTitle')}
                  subtitle={t('analytics.noContestsSub')}
                />
              ) : (
                <View style={styles.listGap}>
                  {[...data.rating.history].reverse().slice(0, 12).map((rc) => (
                    <Pressable
                      key={rc.contestId}
                      accessibilityRole="button"
                      onPress={() => {
                        triggerSelectionHaptic();
                        router.push(`/contest/${rc.contestId}` as never);
                      }}
                      style={({ pressed }) => [
                        styles.contestRow,
                        rtlRow,
                        {
                          backgroundColor: theme.colors.surfaceElevated,
                          borderColor: theme.colors.border,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                          {rc.contestName}
                        </Text>
                        <Text style={[styles.rowSub, { color: theme.colors.textMuted }, rtlText]}>
                          {t('analytics.rankLabel', { rank: formatNumber(rc.rank) })} · {`\u2066${rc.oldRating} → ${rc.newRating}\u2069`}
                        </Text>
                      </View>
                      <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                        <View
                          style={[
                            styles.deltaBadge,
                            {
                              backgroundColor: rc.delta >= 0 ? theme.colors.successMuted : theme.colors.dangerMuted,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.deltaPill,
                              { color: rc.delta >= 0 ? theme.colors.success : theme.colors.danger },
                            ]}
                          >
                            {`\u2066${rc.delta >= 0 ? `+${rc.delta}` : rc.delta}\u2069`}
                          </Text>
                        </View>
                        <Chevron size={15} color={theme.colors.textMuted} />
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
            </SurfaceCard>
          </>
        ) : null}

        {/* TAB 2: PROBLEMS & VERDICTS */}
        {data && tab === 'problems' ? (
          <>
            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('analytics.uniqueSolved')}
                value={formatNumber(data.problems.uniqueSolvedCount)}
                accentColor={theme.colors.brandPrimary}
              />
              <StatTile
                label={t('analytics.totalAttempts')}
                value={formatNumber(data.problems.totalSubmissions)}
              />
              <StatTile
                label={t('analytics.acRate')}
                value={data.problems.acceptanceRatePct !== null ? `${data.problems.acceptanceRatePct}%` : '—'}
                accentColor={theme.colors.success}
              />
            </View>

            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('analytics.avgDifficulty')}
                value={
                  data.problems.avgSolvedDifficulty !== null
                    ? formatNumber(data.problems.avgSolvedDifficulty)
                    : '—'
                }
              />
              <StatTile
                label={t('analytics.upsolved')}
                value={formatNumber(data.problems.upsolvedCount)}
                accentColor={theme.colors.accentCyan}
              />
              <StatTile
                label={t('analytics.firstTryAc')}
                value={formatNumber(data.problems.firstTryCleanSolves)}
                accentColor={theme.colors.brandSecondary}
              />
            </View>

            <SurfaceCard>
              <SectionHeader title={t('analytics.difficultyDistribution')} />
              <DifficultyBarChart
                data={data.problems.difficultyDistribution}
                onSelectBucket={(bucket) => {
                  setBucketFilter('all');
                  setActiveBucket(bucket);
                }}
              />
              {data.problems.unratedSolvedCount > 0 ? (
                <Text style={[styles.rowSub, { color: theme.colors.textMuted }, rtlText]}>
                  {t('analytics.unratedExcludedNote', { n: formatNumber(data.problems.unratedSolvedCount) })}
                </Text>
              ) : null}
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader title={t('analytics.verdictDistribution')} />
              <View style={styles.listGap}>
                {data.problems.verdictDistribution.slice(0, 7).map((v) => (
                  <View key={v.verdict} style={styles.verdictRow}>
                    <View style={[styles.verdictTop, rtlRow]}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }]}>
                        {localizeVerdict(v.verdict, locale)}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.colors.textSecondary }]}>
                        {formatNumber(v.count)} ({v.pct}%)
                      </Text>
                    </View>
                    <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceSubtle }]}>
                      <View
                        style={[
                          styles.barFill,
                          {
                            width: `${Math.max(2, v.pct)}%`,
                            backgroundColor: getVerdictColor(v.verdict),
                          },
                        ]}
                      />
                    </View>
                  </View>
                ))}
              </View>
            </SurfaceCard>
          </>
        ) : null}

        {/* TAB 3: INTERACTIVE TOPICS */}
        {data && tab === 'topics' ? (
          <>
            <SurfaceCard>
              <SectionHeader
                title={t('analytics.topicMastery')}
                subtitle={t('analytics.weakTopicsNote')}
              />
              <View style={styles.listGap}>
                {data.topics.weakestCoreTopics.map((topic) => (
                  <Pressable
                    key={topic.tag}
                    testID={`topic-row-${topic.tag}`}
                    accessibilityRole="button"
                    onPress={() => {
                      triggerSelectionHaptic();
                      setActiveTopic(topic.tag);
                    }}
                    style={({ pressed }) => [
                      styles.topicRow,
                      rtlRow,
                      {
                        backgroundColor: theme.colors.surfaceElevated,
                        borderColor: theme.colors.border,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                        {localizeTopicTag(topic.tag, locale)}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.colors.textMuted }, rtlText]}>
                        {t('analytics.topicStatsRow', {
                          solved: formatNumber(topic.uniqueSolved),
                          stuck: formatNumber(topic.attemptedUnsolved),
                          avg: topic.avgDifficulty ?? '—',
                        })}
                      </Text>
                    </View>
                    <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                      <PillBadge
                        label={t('analytics.focusScoreBadge', { score: topic.practicePriorityScore })}
                        tone="gold"
                      />
                      <Chevron size={15} color={theme.colors.textMuted} />
                    </View>
                  </Pressable>
                ))}
              </View>
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader title={t('spectrum.skills')} subtitle={t('spectrum.skillReadout')} />
              <SkillConstellation topics={data.topics.topics} onSelect={setActiveTopic} />
              <SectionHeader title={t('analytics.allSolvedTopics')} />
              <View style={styles.listGap}>
                {data.topics.topics
                  .filter((x) => x.uniqueSolved > 0)
                  .slice(0, 15)
                  .map((topic) => (
                    <Pressable
                      key={topic.tag}
                      accessibilityRole="button"
                      onPress={() => {
                        triggerSelectionHaptic();
                        setActiveTopic(topic.tag);
                      }}
                      style={({ pressed }) => [
                        styles.verdictTop,
                        rtlRow,
                        styles.solvedTopicRow,
                        { borderBottomColor: theme.colors.divider, opacity: pressed ? 0.72 : 1 },
                      ]}
                    >
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }]}>
                        {localizeTopicTag(topic.tag, locale)}
                      </Text>
                      <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                        <Text style={[styles.rowSub, { color: theme.colors.textSecondary }]}>
                          {t('analytics.topicSolvedRow', { solved: formatNumber(topic.uniqueSolved) })}
                          {topic.avgDifficulty ? ` · ${t('analytics.avgPrefix', { avg: topic.avgDifficulty })}` : ''}
                        </Text>
                        <Chevron size={14} color={theme.colors.textMuted} />
                      </View>
                    </Pressable>
                  ))}
              </View>
            </SurfaceCard>
          </>
        ) : null}

        {/* TAB 4: CALENDAR & ASCENT PATH */}
        {data && tab === 'calendar' ? (
          <>
            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('home.currentStreak')}
                value={t('common.daysShort', { n: formatNumber(data.calendar.currentStreak) })}
                accentColor={theme.colors.brandSecondary}
              />
              <StatTile
                label={t('analytics.longestStreak')}
                value={t('common.daysShort', { n: formatNumber(data.calendar.longestStreak) })}
                accentColor={theme.colors.brandPrimary}
              />
              <StatTile
                label={t('analytics.activeDaysTotal')}
                value={formatNumber(data.calendar.activeDaysTotal)}
                accentColor={theme.colors.accentCyan}
              />
            </View>

            <SurfaceCard>
              <SectionHeader
                title={t('analytics.ascentPath')}
                actionLabel={t('analytics.viewCalendar')}
                onAction={() => router.push('/calendar' as never)}
              />
              <AscentPathChart ascent={data.ascentPath} />
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader
                title={t('analytics.activityHeatmap')}
                actionLabel={data.calendar.timezone}
                onAction={() => router.push('/calendar' as never)}
              />
              <ActivityHeatmap
                cells={data.calendar.yearlyHeatmap}
                weeksToShow={26}
                onSelectDay={(cell) => setActiveDay(cell.localDate)}
              />
              <Text style={[styles.rowSub, { color: theme.colors.textSecondary }, rtlText]}>
                {t('analytics.monthComparison', {
                  current: formatNumber(data.calendar.solvedThisMonth),
                  last: formatNumber(data.calendar.solvedLastMonth),
                  delta:
                    data.calendar.monthlyComparisonDelta >= 0
                      ? `+${data.calendar.monthlyComparisonDelta}`
                      : String(data.calendar.monthlyComparisonDelta),
                })}
              </Text>
            </SurfaceCard>
          </>
        ) : null}
      </ScrollView>

      {/* Interactive Difficulty Bucket Drilldown Sheet */}
      <DetailSheet
        testID="difficulty-bucket-sheet"
        visible={activeBucket !== null}
        onClose={() => setActiveBucket(null)}
        title={
          activeBucket !== null
            ? t('charts.bucketTitle', { bucket: formatNumber(activeBucket), max: formatNumber(activeBucket + 99) })
            : ''
        }
        subtitle={t('charts.bucketSubtitle')}
      >
        <View style={[styles.filterRow, rtlRow]}>
          {(['all', 'solved', 'attempted', 'unsolved'] as BucketStatusFilter[]).map((f) => {
            const active = bucketFilter === f;
            const label =
              f === 'all'
                ? t('charts.filterAll')
                : f === 'solved'
                  ? t('charts.statusSolved')
                  : f === 'attempted'
                    ? t('charts.statusAttempted')
                    : t('charts.statusUnsolved');
            return (
              <Pressable
                key={f}
                onPress={() => setBucketFilter(f)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surfaceSubtle,
                    borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 11.5,
                    fontWeight: '700',
                    color: active ? theme.colors.textOnAccent : theme.colors.textSecondary,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {bucketQuery.isLoading ? (
          <View style={{ paddingVertical: 24, alignItems: 'center' }}>
            <ActivityIndicator color={theme.colors.brandPrimary} />
          </View>
        ) : filteredBucketProblems.length === 0 ? (
          <Text style={[styles.rowSub, { color: theme.colors.textMuted, textAlign: 'center', paddingVertical: 16 }]}>
            {t('charts.bucketEmpty')}
          </Text>
        ) : (
          <View style={styles.listGap}>
            {filteredBucketProblems.slice(0, 30).map((item) => (
              <Pressable
                key={item.problemKey}
                accessibilityRole="button"
                onPress={() => void Linking.openURL(item.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                style={({ pressed }) => [
                  styles.contestRow,
                  rtlRow,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                    {`\u2066${item.problemKey} · ${item.problemName}\u2069`}
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.colors.textMuted }, rtlText]} numberOfLines={1}>
                    {item.tags.slice(0, 3).map((tg) => localizeTopicTag(tg, locale)).join(' · ') || t('common.untagged')}
                    {item.attempts > 0 ? ` · ${t('charts.attemptsShort', { n: item.attempts })}` : ''}
                  </Text>
                </View>
                <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                  <PillBadge
                    label={
                      item.status === 'solved'
                        ? t('charts.statusSolved')
                        : item.status === 'attempted'
                          ? t('charts.statusAttempted')
                          : t('charts.statusUnsolved')
                    }
                    tone={item.status === 'solved' ? 'success' : item.status === 'attempted' ? 'warning' : 'neutral'}
                  />
                  <ExternalLink size={14} color={theme.colors.brandPrimary} />
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </DetailSheet>

      {/* Interactive Topic Detail Sheet + Instant Focused Training */}
      <DetailSheet
        testID="topic-detail-sheet"
        visible={activeTopic !== null}
        onClose={() => setActiveTopic(null)}
        title={activeTopic ? t('charts.topicDetailTitle', { topic: localizeTopicTag(activeTopic, locale) }) : ''}
        subtitle={
          topicQuery.data
            ? t('charts.topicDetailSub', {
                solved: formatNumber(topicQuery.data.uniqueSolved),
                attempted: formatNumber(topicQuery.data.attemptedUnsolved),
                subs: formatNumber(topicQuery.data.totalSubmissions),
              })
            : undefined
        }
        footer={
          activeTopic ? (
            <ActionButton
              testID="topic-sheet-start-focused"
              label={t('charts.startFocusedTraining')}
              onPress={() => focusedPlanMutation.mutate(activeTopic)}
              loading={focusedPlanMutation.isPending}
              variant="primary"
              icon={<Target size={15} color={theme.colors.textOnAccent} />}
            />
          ) : undefined
        }
      >
        {topicQuery.isLoading ? (
          <View style={{ paddingVertical: 24, alignItems: 'center' }}>
            <ActivityIndicator color={theme.colors.brandPrimary} />
          </View>
        ) : topicQuery.data ? (
          <>
            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('charts.topicMlSkill')}
                value={topicQuery.data.masteryRating !== null ? formatNumber(topicQuery.data.masteryRating) : '—'}
                sublabel={
                  topicQuery.data.masteryUncertainty !== null
                    ? t('charts.topicUncertainty', { u: formatNumber(topicQuery.data.masteryUncertainty) })
                    : undefined
                }
                accentColor={theme.colors.brandPrimary}
              />
              <StatTile
                label={t('analytics.acRate')}
                value={topicQuery.data.acceptanceRatePct !== null ? `${topicQuery.data.acceptanceRatePct}%` : '—'}
                accentColor={theme.colors.success}
              />
              <StatTile
                label={t('analytics.avgDifficulty')}
                value={topicQuery.data.avgDifficulty !== null ? formatNumber(topicQuery.data.avgDifficulty) : '—'}
              />
            </View>

            {topicQuery.data.errorExamples.length > 0 ? (
              <View style={styles.listGap}>
                <Text style={[styles.sectionSubTitle, { color: theme.colors.textSecondary }, rtlText]}>
                  {t('charts.topicErrorExamples')}
                </Text>
                {topicQuery.data.errorExamples.map((ex) => (
                  <Pressable
                    key={ex.problemKey}
                    accessibilityRole="button"
                    onPress={() => void Linking.openURL(ex.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                    style={[
                      styles.contestRow,
                      rtlRow,
                      { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                    ]}
                  >
                    <XCircle size={16} color={theme.colors.verdictWa} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                        {`\u2066${ex.problemKey} · ${ex.problemName}\u2069`}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.colors.textMuted }, rtlText]}>
                        {localizeVerdict(ex.verdict, locale)} · {t('charts.attemptsShort', { n: ex.attempts })}
                      </Text>
                    </View>
                    <ExternalLink size={14} color={theme.colors.brandPrimary} />
                  </Pressable>
                ))}
              </View>
            ) : null}

            {topicQuery.data.recentSolves.length > 0 ? (
              <View style={styles.listGap}>
                <Text style={[styles.sectionSubTitle, { color: theme.colors.textSecondary }, rtlText]}>
                  {t('charts.topicRecentSolves')}
                </Text>
                {topicQuery.data.recentSolves.map((sp) => (
                  <Pressable
                    key={sp.problemKey}
                    accessibilityRole="button"
                    onPress={() => void Linking.openURL(sp.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                    style={[
                      styles.contestRow,
                      rtlRow,
                      { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                    ]}
                  >
                    <CheckCircle2 size={16} color={theme.colors.verdictAc} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                        {`\u2066${sp.problemKey} · ${sp.problemName}\u2069`}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.colors.textMuted }, rtlText]}>
                        {sp.problemRating ?? t('common.unrated')}
                      </Text>
                    </View>
                    <ExternalLink size={14} color={theme.colors.brandPrimary} />
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </DetailSheet>

      {/* Interactive Daily Activity Drilldown Sheet */}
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
  title: { ...TYPOGRAPHY.h1 },
  rangeRow: { gap: SPACING.sm },
  rangeChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADII.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileRow: { gap: SPACING.sm },
  listGap: { gap: SPACING.sm },
  contestRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  rowTitle: { ...TYPOGRAPHY.bodyStrong },
  rowSub: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  sectionSubTitle: { ...TYPOGRAPHY.caption, fontWeight: '700' },
  deltaBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADII.sm,
  },
  deltaPill: { ...TYPOGRAPHY.caption, fontWeight: '700', fontVariant: ['tabular-nums'] },
  verdictRow: { gap: 5 },
  verdictTop: { justifyContent: 'space-between', alignItems: 'center' },
  barTrack: { height: 7, borderRadius: RADII.pill, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: RADII.pill },
  topicRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  solvedTopicRow: {
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  filterRow: { flexWrap: 'wrap', gap: 6 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
});
