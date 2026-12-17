import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { keepLocalSnapshot } from '../../src/lib/local-query-placeholder';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { localizeTopicTag } from '@anodos/training';
import {
  computeContestImprovementTrend,
  mineCrossContestPatterns,
  rankContestUpsolves,
  type ContestAnalysis,
  type ContestImprovementTrend,
  type CrossContestPatternReport,
  type CrossContestWeaknessFinding,
  type UpsolveRecommendation,
} from '@anodos/contest-intel';
import { useTheme } from '../../src/providers/ThemeProvider';
import { ContestScheduleCard } from '../../src/components/ContestScheduleCard';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { createAndSaveFocusedTrainingPlan } from '../../src/local/focused-training';
import { triggerSelectionHaptic } from '../../src/lib/haptics';
import { ArchitecturalPattern } from '../../src/components/ArchitecturalPattern';
import {
  ActionButton,
  EmptyState,
  PillBadge,
  SectionHeader,
  StatTile,
  SurfaceCard,
  ToastBanner,
} from '../../src/components/UiPrimitives';

type ContestFilter = 'all' | 'official' | 'virtual' | 'rated';

interface ContestsHubData {
  analyses: ContestAnalysis[];
  patterns: CrossContestPatternReport;
  trend: ContestImprovementTrend;
  upsolves: UpsolveRecommendation[];
}

export default function ContestsScreen() {
  const { theme, contest, upcomingContests, refreshSchedule, canRecommendProblem } = useTheme();
  const [showUpcoming, setShowUpcoming] = useState(false);
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber, formatDate } = useI18n();
  const { activeHandle, timezone } = useAuth();
  const {
    repo,
    contestStore,
    contestSync,
    syncContestsNow,
    isContestSyncing,
    cfDataRevision,
    contestRevision,
    bumpTrainingRevision,
  } = useLocalCore();
  const router = useRouter();
  const qc = useQueryClient();
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const [filter, setFilter] = useState<ContestFilter>('all');
  const [toast, setToast] = useState<string | null>(null);

  const hubQuery = useQuery<ContestsHubData>({
    queryKey: ['contests-hub-local', activeHandle, cfDataRevision, contestRevision],
    enabled: Boolean(activeHandle && repo && contestStore && contestSync),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: async () => {
      let analyses = await contestStore!.listContestAnalyses(activeHandle!, 80);
      if (analyses.length === 0) {
        const localRes = await contestSync!.analyzeFromLocalRepo(repo!, activeHandle!, { maxContests: 30 });
        analyses = localRes.analyses;
      }
      const [profile, solved, cachedPatterns] = await Promise.all([
        repo!.getCfProfile(activeHandle!),
        repo!.getSolvedProblems(activeHandle!),
        contestStore!.getPatternSnapshot(activeHandle!),
      ]);
      const nowSec = Math.floor(Date.now() / 1000);
      const patterns =
        cachedPatterns && cachedPatterns.contestsAnalyzed === analyses.length
          ? cachedPatterns
          : mineCrossContestPatterns(analyses, {
              handle: activeHandle!,
              cutoffTimeSeconds: nowSec,
              currentUserRating: profile?.rating ?? null,
            });
      const trend = computeContestImprovementTrend(analyses, nowSec);
      const solvedSet = new Set(solved.map((s) => s.problemKey));
      const weakTopics = patterns.supportedWeaknesses.map((w) => w.topic);
      const upsolves = rankContestUpsolves({
        analyses,
        solvedKeys: solvedSet,
        userRating: profile?.rating ?? null,
        weakTopics,
        limit: 5,
      });
      return { analyses, patterns, trend, upsolves };
    },
  });

  const focusedPlanMutation = useMutation({
    mutationFn: async (opts: { topic: string; finding?: CrossContestWeaknessFinding | null }) => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      return createAndSaveFocusedTrainingPlan({
        repo,
        contestStore,
        handle: activeHandle,
        topic: opts.topic,
        finding: opts.finding,
        timezone,
        locale,
      });
    },
    onSuccess: (_plan, vars) => {
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-plan-local'] });
      qc.invalidateQueries({ queryKey: ['dashboard-local'] });
      setToast(
        t('charts.focusedPlanCreated', {
          topic: localizeTopicTag(vars.topic, locale),
        }),
      );
      router.push('/(tabs)/train');
    },
  });

  const data = hubQuery.data;

  const filteredContests = useMemo(() => {
    const list = data?.analyses ?? [];
    if (filter === 'official') return list.filter((c) => c.participationType === 'official');
    if (filter === 'virtual') return list.filter((c) => c.participationType === 'virtual');
    if (filter === 'rated') return list.filter((c) => c.rated);
    return list;
  }, [data?.analyses, filter]);

  const handleRefresh = async () => {
    await syncContestsNow({ maxRemoteContestsPerPass: 5 }).catch(() => {});
    await hubQuery.refetch();
  };

  const getPhaseBadge = (state: ContestAnalysis['analysisState']) => {
    if (state === 'pending') return { label: t('contests.phasePending'), tone: 'warning' as const };
    if (state === 'updated') return { label: t('contests.phaseUpdated'), tone: 'cyan' as const };
    return { label: t('contests.phaseReady'), tone: 'success' as const };
  };

  const getTypeLabel = (type: ContestAnalysis['participationType']) => {
    if (type === 'official') return t('contests.typeOfficial');
    if (type === 'virtual') return t('contests.typeVirtual');
    if (type === 'out_of_competition') return t('contests.typeOutOfComp');
    return t('contests.typePractice');
  };

  const renderContestRow = ({ item }: { item: ContestAnalysis }) => {
    const phase = getPhaseBadge(item.analysisState);
    const delta = item.userRatingDelta;
    return (
      <Pressable
        testID={`contest-row-${item.contestId}`}
        accessibilityRole="button"
        onPress={() => {
          triggerSelectionHaptic();
          router.push(`/contest/${item.contestId}` as never);
        }}
        style={({ pressed }) => [
          styles.contestCard,
          {
            backgroundColor: theme.colors.surface,
            borderColor: item.isPreliminary ? theme.colors.goldBorder : theme.colors.border,
            opacity: pressed ? 0.78 : 1,
          },
        ]}
      >
        <View style={[styles.rowBetween, rtlRow]}>
          <View style={[styles.badgeRow, rtlRow, { flex: 1 }]}>
            <PillBadge label={phase.label} tone={phase.tone} />
            <PillBadge label={getTypeLabel(item.participationType)} tone="neutral" />
          </View>
          {delta !== null ? (
            <View
              style={[
                styles.deltaPill,
                { backgroundColor: delta >= 0 ? theme.colors.successMuted : theme.colors.dangerMuted },
              ]}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  fontVariant: ['tabular-nums'],
                  color: delta >= 0 ? theme.colors.success : theme.colors.danger,
                }}
              >
                {`\u2066${delta >= 0 ? `+${delta}` : delta}\u2069`}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={[styles.rowBetween, rtlRow]}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[styles.contestName, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={2}>
              {item.contestName}
            </Text>
            <Text style={[styles.metaLine, { color: theme.colors.textMuted }, rtlText]}>
              {item.startTimeSeconds ? formatDate(item.startTimeSeconds) : '—'} ·{' '}
              {item.rank !== null
                ? t('analytics.rankLabel', { rank: formatNumber(item.rank) })
                : t('contests.rankUnavailable')}
            </Text>
          </View>
          <Chevron size={17} color={theme.colors.textMuted} />
        </View>

        <View style={[styles.statsStrip, rtlRow, { borderTopColor: theme.colors.divider }]}>
          <Text style={[styles.statItem, { color: theme.colors.verdictAc }]}>
            {t('contests.solvedCountShort', { n: formatNumber(item.solvedCount) })}
          </Text>
          <Text style={[styles.statItem, { color: theme.colors.verdictWa }]}>
            {t('contests.attemptedShort', { n: formatNumber(item.attemptedUnsolvedCount) })}
          </Text>
          {item.upsolvedAfterCount > 0 ? (
            <Text style={[styles.statItem, { color: theme.colors.brandPrimary }]}>
              {t('contests.upsolvedShort', { n: formatNumber(item.upsolvedAfterCount) })}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const featured = contest ?? upcomingContests[0];
  const nextContests = upcomingContests.filter((item) => item.id !== featured?.id).slice(0, 3);
  const allowedUpsolves = (data?.upsolves ?? []).filter((item) => canRecommendProblem(item.problemKey));
  const listHeader = (
    <View style={styles.headerStack}>
      <View style={[styles.topRow, rtlRow]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.title, { color: theme.colors.textPrimary }, rtlText]}>
            {t('contests.title')}
          </Text>
          <Text style={[styles.subtitle, { color: theme.colors.textSecondary }, rtlText]}>
            {t('contests.subtitle')}
          </Text>
        </View>
        <Pressable
          testID="contests-sync-btn"
          accessibilityRole="button"
          accessibilityLabel={t('contests.syncContestsBtn')}
          onPress={() => { void Promise.allSettled([refreshSchedule(), handleRefresh()]); }}
          style={({ pressed }) => [
            styles.syncBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <RefreshCw size={16} color={theme.colors.brandPrimary} />
        </Pressable>
      </View>

      {featured ? <ContestScheduleCard contest={featured}
        onAnalysis={() => router.push(`/contest/${featured.id}`)} /> : (
        <View style={styles.headerStack}>
          <Text style={[TYPOGRAPHY.h3, { color: theme.colors.textPrimary }, rtlText]}>{t('spectrum.scheduleTitle')}</Text>
          <Text style={[TYPOGRAPHY.caption, { color: theme.colors.textSecondary }, rtlText]}>{t('spectrum.scheduleUnavailable')}</Text>
        </View>
      )}
      {nextContests.length > 0 ? <SurfaceCard>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showUpcoming }}
          onPress={() => setShowUpcoming(value => !value)} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={[TYPOGRAPHY.bodyStrong, { color: theme.colors.brandPrimary }, rtlText]}>
            {t(showUpcoming ? 'spectrum.hideUpcoming' : 'spectrum.showUpcoming')}
          </Text>
        </Pressable>
        {showUpcoming ? <View style={styles.headerStack}>
        <Text style={[TYPOGRAPHY.h3, { color: theme.colors.textPrimary }, rtlText]}>{t('spectrum.moreUpcoming')}</Text>
        {nextContests.map((item) => <Pressable key={item.id} accessibilityRole="link"
          onPress={() => void Linking.openURL(`https://codeforces.com/contest/${item.id}`).catch(()=>Alert.alert(t("common.errorGeneric")))}
          style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={[TYPOGRAPHY.bodyStrong, { color: theme.colors.brandPrimary }, rtlText]}>{item.name}</Text>
          <Text style={[TYPOGRAPHY.caption, { color: theme.colors.textSecondary }, rtlText]}>
            {new Date(item.startMs).toLocaleString(locale, { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </Text>
        </Pressable>)}
        </View> : null}
      </SurfaceCard> : null}

      {toast ? <ToastBanner message={toast} tone="success" onDismiss={() => setToast(null)} /> : null}

      {isContestSyncing ? (
        <View style={[styles.quietSyncRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}>
          <RefreshCw size={12} color={theme.colors.brandPrimary} />
          <Text style={[styles.metaLine, { color: theme.colors.textSecondary }]}>
            {t('contests.syncingContests')}
          </Text>
        </View>
      ) : null}

      {/* Cross-Contest Weakness Insights (Evidence-Gated) */}
      {data ? (
        <SurfaceCard variant="hero">
          <ArchitecturalPattern variant="hero" />
          <SectionHeader
            title={t('contests.weaknessSectionTitle')}
            subtitle={t('contests.weaknessSectionSub')}
          />

          {data.patterns.supportedWeaknesses.length > 0 ? (
            <View style={styles.listGap}>
              {data.patterns.supportedWeaknesses.slice(0, 3).map((finding) => (
                <View
                  key={finding.id}
                  testID={`weakness-card-${finding.topic}`}
                  style={[
                    styles.insightCard,
                    { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.goldBorder },
                  ]}
                >
                  <View style={[rtlRow, { alignItems: 'center' }]}>
                    <PillBadge
                      label={localizeTopicTag(finding.topic, locale)}
                      tone="gold"
                      icon={<AlertTriangle size={11} color={theme.colors.brandSecondary} />}
                    />
                  </View>
                  <Text style={[styles.insightMsg, { color: theme.colors.textPrimary }, rtlText]}>
                    {locale === 'ar' ? finding.messageAr : finding.messageEn}
                  </Text>
                  <Text style={[styles.metaLine, { color: theme.colors.textMuted }, rtlText]}>
                    {locale === 'ar' ? finding.evidenceSummaryAr : finding.evidenceSummaryEn}
                  </Text>
                  <ActionButton
                    testID={`start-focused-${finding.topic}`}
                    label={t('charts.startFocusedTraining')}
                    onPress={() => focusedPlanMutation.mutate({ topic: finding.topic, finding })}
                    loading={focusedPlanMutation.isPending}
                    variant="primary"
                    icon={<Target size={14} color={theme.colors.textOnAccent} />}
                    style={{ minHeight: 40 }}
                  />
                </View>
              ))}
            </View>
          ) : (
            <View
              style={[
                styles.insufficientBox,
                { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
              ]}
            >
              <Sparkles size={16} color={theme.colors.brandPrimary} />
              <Text style={[styles.metaLine, { color: theme.colors.textSecondary, flex: 1 }, rtlText]}>
                {locale === 'ar'
                  ? data.patterns.insufficientDataNoticeAr ?? t('contests.emptySub')
                  : data.patterns.insufficientDataNoticeEn ?? t('contests.emptySub')}
              </Text>
            </View>
          )}
        </SurfaceCard>
      ) : null}

      {/* Improvement Trend Summary */}
      {data?.trend.hasEnoughContests ? (
        <SurfaceCard>
          <SectionHeader title={t('contests.trendsTitle')} subtitle={t('contests.trendsSub')} />
          <View style={[styles.tileRow, rtlRow]}>
            <StatTile
              label={t('contests.solvesDeltaLabel')}
              value={data.trend.recentAvgSolves !== null ? data.trend.recentAvgSolves.toFixed(1) : '—'}
              sublabel={
                data.trend.solvesDelta !== null
                  ? `${data.trend.solvesDelta >= 0 ? '+' : ''}${data.trend.solvesDelta.toFixed(1)}`
                  : undefined
              }
              accentColor={(data.trend.solvesDelta ?? 0) >= 0 ? theme.colors.success : theme.colors.danger}
            />
            <StatTile
              label={t('contests.avgSolvedDiff')}
              value={
                data.trend.recentAvgSolvedDiff !== null
                  ? formatNumber(Math.round(data.trend.recentAvgSolvedDiff))
                  : '—'
              }
              accentColor={theme.colors.brandPrimary}
            />
          </View>
          <Text style={[styles.metaLine, { color: theme.colors.textSecondary }, rtlText]}>
            {locale === 'ar' ? data.trend.summaryAr : data.trend.summaryEn}
          </Text>
          {data.trend.topicTrends.length > 0 ? (
            <View style={[styles.badgeRow, rtlRow]}>
              {data.trend.topicTrends.slice(0, 4).map((tt) => (
                <PillBadge
                  key={tt.topic}
                  label={`${localizeTopicTag(tt.topic, locale)} ${tt.deltaPct >= 0 ? '+' : ''}${Math.round(tt.deltaPct)}%`}
                  tone={tt.direction === 'improving' ? 'success' : tt.direction === 'declining' ? 'danger' : 'neutral'}
                  icon={<TrendingUp size={10} color={theme.colors.brandPrimary} />}
                />
              ))}
            </View>
          ) : null}
        </SurfaceCard>
      ) : null}

      {/* Priority Upsolving Queue */}
      {allowedUpsolves.length > 0 ? (
        <SurfaceCard>
          <SectionHeader title={t('contests.upsolveQueueTitle')} subtitle={t('contests.upsolveQueueSub')} />
          <View style={styles.listGap}>
            {allowedUpsolves.slice(0, 4).map((up) => (
              <Pressable
                key={up.problemKey}
                accessibilityRole="button"
                onPress={() => void Linking.openURL(up.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                style={({ pressed }) => [
                  styles.upsolveRow,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <View style={[styles.rowBetween, rtlRow]}>
                  <Text style={[styles.upsolveTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]} numberOfLines={1}>
                    {`\u2066${up.problemKey} · ${up.problemName}\u2069`}
                  </Text>
                  <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                    <PillBadge label={up.problemRating ? String(up.problemRating) : t('common.unrated')} tone="accent" />
                    <ExternalLink size={14} color={theme.colors.brandPrimary} />
                  </View>
                </View>
                <Text style={[styles.metaLine, { color: theme.colors.textSecondary }, rtlText]}>
                  {locale === 'ar' ? up.reasonAr : up.reasonEn}
                </Text>
              </Pressable>
            ))}
          </View>
        </SurfaceCard>
      ) : null}

      {/* History Header + Filter Chips */}
      <View style={styles.historyHeaderBlock}>
        <SectionHeader title={t('contests.historyTitle')} />
        <View style={[styles.filterRow, rtlRow]}>
          {(['all', 'official', 'virtual', 'rated'] as ContestFilter[]).map((f) => {
            const active = filter === f;
            const label =
              f === 'all'
                ? t('contests.filterAll')
                : f === 'official'
                  ? t('contests.filterOfficial')
                  : f === 'virtual'
                    ? t('contests.filterVirtual')
                    : t('contests.filterRated');
            return (
              <Pressable
                key={f}
                testID={`contest-filter-${f}`}
                accessibilityRole="button"
                onPress={() => {
                  setFilter(f);
                  triggerSelectionHaptic();
                }}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surface,
                    borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 12,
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
      </View>
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <FlatList
        data={filteredContests}
        keyExtractor={(item) => String(item.contestId)}
        renderItem={renderContestRow}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          <View style={{ paddingTop: SPACING.md }}>
            <SurfaceCard>
              <EmptyState
                icon={<Trophy size={22} color={theme.colors.brandSecondary} />}
                title={t('contests.emptyTitle')}
                subtitle={t('contests.emptySub')}
              />
            </SurfaceCard>
          </View>
        }
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={{ height: SPACING.sm }} />}
        initialNumToRender={10}
        maxToRenderPerBatch={12}
        windowSize={7}
        refreshControl={
          <RefreshControl
            refreshing={hubQuery.isRefetching || isContestSyncing}
            onRefresh={() => void handleRefresh()}
            tintColor={theme.colors.brandPrimary}
          />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  listContent: { padding: SPACING.lg, paddingBottom: 40 },
  headerStack: { gap: SPACING.lg, marginBottom: SPACING.md },
  topRow: { justifyContent: 'space-between', alignItems: 'flex-start', gap: SPACING.md },
  title: { ...TYPOGRAPHY.h1 },
  subtitle: { ...TYPOGRAPHY.caption },
  syncBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quietSyncRow: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  listGap: { gap: SPACING.sm },
  insightCard: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  insightMsg: { ...TYPOGRAPHY.bodyStrong },
  insufficientBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  tileRow: { gap: SPACING.sm },
  badgeRow: { flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  upsolveRow: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 4,
  },
  upsolveTitle: { ...TYPOGRAPHY.bodyStrong },
  historyHeaderBlock: { gap: SPACING.sm },
  filterRow: { gap: SPACING.xs, flexWrap: 'wrap' },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  contestCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  rowBetween: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  contestName: { ...TYPOGRAPHY.bodyStrong },
  metaLine: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  deltaPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: RADII.sm },
  statsStrip: {
    borderTopWidth: 1,
    paddingTop: SPACING.xs + 2,
    gap: SPACING.md,
    flexWrap: 'wrap',
  },
  statItem: { fontSize: 11.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
