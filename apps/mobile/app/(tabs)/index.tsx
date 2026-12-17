import {rankProgress} from '@anodos/shared';
import {RecommendationActions} from '../../src/components/RecommendationActions';
import React, { useEffect, useState } from 'react';
import {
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
import { useQuery } from '@tanstack/react-query';
import { keepLocalSnapshot } from '../../src/lib/local-query-placeholder';
import {
  Award,
  Bell,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flame,
  Settings,
  Sparkles,
  Target,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { localizeTopicTag } from '@anodos/training';
import type { ContestAnalysis } from '@anodos/contest-intel';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { useNetworkStatus } from '../../src/hooks/useNetworkStatus';
import { useCoachRecommendations } from '../../src/hooks/useCoachRecommendations';
import { loadLocalDashboard, type LocalDashboardView } from '../../src/local/local-queries';
import { triggerSelectionHaptic } from '../../src/lib/haptics';
import { AnodosLogo } from '../../src/components/AnodosLogo';
import { ArchitecturalPattern } from '../../src/components/ArchitecturalPattern';
import { AscentReveal } from '../../src/components/AscentReveal';
import {
  ActionButton,
  DashboardSkeleton,
  ErrorBanner,
  FreshnessBanner,
  PillBadge,
  SectionHeader,
  StatTile,
  SurfaceCard,
  ToastBanner,
} from '../../src/components/UiPrimitives';
import { RatingChart } from '../../src/components/charts/RatingChart';
import { ContestScheduleCard } from '../../src/components/ContestScheduleCard';

/**
 * ANODOS v3.0 Decluttered Executive Home Dashboard.
 * Answers the 6 essential competitor questions at a glance:
 *  1. Current Rating & Recent Progress
 *  2. Today's Recommendation + One Clear Primary Action
 *  3. Weekly Training Goal & Current Streak
 *  4. Recent Contest Insight (from Local Contest Intelligence)
 *  5. Interactive Rating Trajectory (tap -> Open Contest Details)
 *  6. Achievements
 */
export default function HomeScreen() {
  const { theme, spectrum, contest, canRecommendProblem, isLiveContest } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber, formatDate } = useI18n();
  const { isReady, activeHandle, timezone, mode } = useAuth();
  const {
    repo,
    syncService,
    contestStore,
    syncHandleNow,
    cfDataRevision,
    contestRevision,
    isBackgroundSyncing,
  } = useLocalCore();
  const { isOffline } = useNetworkStatus();
  const router = useRouter();
  const [showChart, setShowChart] = useState(false);
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  useEffect(() => {
    if (isReady && !activeHandle) {
      router.replace('/onboarding');
    }
  }, [isReady, activeHandle, router]);

  const query = useQuery<LocalDashboardView>({
    queryKey: ['dashboard-local', activeHandle, timezone, cfDataRevision],
    enabled: Boolean(activeHandle && repo && syncService),
    placeholderData: keepLocalSnapshot(activeHandle, timezone),
    queryFn: () => loadLocalDashboard(repo!, syncService!, activeHandle!, timezone),
  });
  const recsQuery = useCoachRecommendations(Boolean(query.data));

  const latestContestQuery = useQuery<ContestAnalysis | null>({
    queryKey: ['home-latest-contest-local', activeHandle, cfDataRevision, contestRevision],
    enabled: Boolean(activeHandle && contestStore),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: async () => {
      const list = await contestStore!.listContestAnalyses(activeHandle!, 1);
      return list[0] ?? null;
    },
  });

  const handleForceRefresh = async () => {
    if (!activeHandle) return;
    await syncHandleNow(activeHandle, true).catch(() => {});
    await query.refetch();
  };

  if (!isReady || !activeHandle) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]}>
        <View style={styles.scroll}>
          <DashboardSkeleton />
        </View>
      </SafeAreaView>
    );
  }

  const data = query.data;
  const progress = rankProgress(data?.profile.rating);
  const focus = data?.smartRecommendation.recommendedTopic;
  const latestContest = latestContestQuery.data && !isLiveContest(latestContestQuery.data.contestId)
    ? latestContestQuery.data : null;
  const rankHex = data
    ? theme.mode === 'dark'
      ? data.rankInfo.hexDark
      : data.rankInfo.hexLight
    : theme.colors.brandPrimary;

  const recommendation = recsQuery.data?.items.find((problem) => canRecommendProblem(problem.problemKey));

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => {
              void handleForceRefresh();
            }}
            tintColor={theme.colors.brandPrimary}
          />
        }
      >
        {/* Top Brand Header */}
        <View style={[styles.topHeader, rtlRow]}>
          <AnodosLogo variant="primary" size={44} />
          <View style={[styles.headerActions, rtlRow]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('profile.notifications')}
              onPress={() => router.push('/notifications' as never)}
              style={({ pressed }) => [
                styles.iconBtn,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Bell size={18} color={theme.colors.textSecondary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('profile.settings')}
              onPress={() => router.push('/settings' as never)}
              style={({ pressed }) => [
                styles.iconBtn,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Settings size={18} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        </View>



        {spectrum === 'contest' && contest ? <ContestScheduleCard contest={contest}
          onAnalysis={() => router.push(`/contest/${contest.id}`)} /> : null}

        <FreshnessBanner
          freshness={data?.freshness}
          isOffline={isOffline}
          refreshing={query.isRefetching || isBackgroundSyncing}
          onRefresh={() => {
            void handleForceRefresh();
          }}
        />

        {query.isLoading && !data ? <DashboardSkeleton /> : null}

        {query.isError && !data ? (
          <ErrorBanner
            message={t('common.errorGeneric')}
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {data ? (
          <>
            {/* 1. Competitor Rating & Progress Hero */}
            <AscentReveal>
              <SurfaceCard variant="hero">
                <ArchitecturalPattern variant="hero" />
                <View style={[styles.profileRow, rtlRow]}>
                  <View style={[styles.profileIdentity, { alignItems: isRTL ? 'flex-end' : 'flex-start' }]}>
                    <View style={[styles.rankPill, { borderColor: rankHex, backgroundColor: `${rankHex}1A` }]}>
                      <Text style={[styles.rankPillText, { color: rankHex }]}>
                        {locale === 'ar' ? data.rankInfo.labelAr : data.rankInfo.label}
                      </Text>
                    </View>
                    <Text
                      testID="dashboard-handle"
                      style={[styles.handleText, { color: theme.colors.textPrimary }, rtlText]}
                      numberOfLines={1}
                    >
                      {data.profile.handle}
                    </Text>
                    <Text style={[styles.metaSmall, { color: theme.colors.textMuted }, rtlText]} numberOfLines={1}>
                      {mode === 'guest' ? t('home.localModeLabel') : t('home.cloudModeLabel')}
                    </Text>
                  </View>

                  <View style={[styles.ratingHeroBox, { alignItems: isRTL ? 'flex-start' : 'flex-end' }]}>
                    <Text style={[styles.ratingLabel, { color: theme.colors.textMuted }]}>
                      {t('home.currentRating')}
                    </Text>
                    <Text style={[styles.ratingHeroValue, { color: rankHex }]}>
                      {data.profile.rating !== null ? formatNumber(data.profile.rating) : '—'}
                    </Text>
                    {data.performance.recentRatingChange !== null ? (
                      <View
                        style={[
                          styles.deltaBadge,
                          {
                            backgroundColor:
                              data.performance.recentRatingChange >= 0
                                ? theme.colors.successMuted
                                : theme.colors.dangerMuted,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.deltaText,
                            {
                              color:
                                data.performance.recentRatingChange >= 0
                                  ? theme.colors.success
                                  : theme.colors.danger,
                            },
                          ]}
                        >
                          {`\u2066${data.performance.recentRatingChange >= 0 ? `+${data.performance.recentRatingChange}` : data.performance.recentRatingChange}\u2069`}{' '}
                          {t('home.recentDelta')}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                {progress ? <View style={{gap:8}}>
                  <View style={[rtlRow,{justifyContent:'space-between',flexWrap:'wrap',gap:4}]}>
                    <Text style={[TYPOGRAPHY.body,rtlText,{color:theme.colors.textPrimary,fontWeight:'700'}]}>
                      {t('train.nextRank')} · {'⁦'+progress.next.label+' '+progress.next.minRating+'⁩'}
                    </Text>
                    <Text style={[TYPOGRAPHY.caption,rtlText,{color:theme.colors.brandPrimary}]}>{t('train.pointsLeft',{n:progress.remaining})}</Text>
                  </View>
                  <View accessibilityRole="progressbar" accessibilityLabel={t('train.nextRank')}
                    accessibilityValue={{min:0,max:100,now:Math.round(100*progress.fraction)}}
                    style={[rtlRow,{height:6,borderRadius:8,backgroundColor:theme.colors.surfaceSubtle}]}>
                    <View style={{width:`${100*progress.fraction}%`,backgroundColor:rankHex,borderRadius:8}}/>
                  </View>
                </View>:null}
                {data.performance.personalGoal != null ? <Text style={[TYPOGRAPHY.body,rtlText,{color:theme.colors.textPrimary}]}>
                  {t('train.personalGoal')} · {data.performance.personalGoal}
                </Text> : null}
                <View style={[styles.tileRow, rtlRow]}>
                  <StatTile
                    label={t('home.maxRating')}
                    value={data.profile.maxRating !== null ? formatNumber(data.profile.maxRating) : '—'}
                    accentColor={theme.colors.brandSecondary}
                  />
                  <StatTile
                    label={t('analytics.uniqueSolved')}
                    value={formatNumber(data.performance.uniqueSolvedCount)}
                    accentColor={theme.colors.brandPrimary}
                  />
                </View>
              </SurfaceCard>
            </AscentReveal>

        {data ? (
          <SurfaceCard>

            <Text style={[TYPOGRAPHY.caption, { color: theme.colors.brandPrimary }, rtlText]}>{t('home.dailyMission')}</Text>
            <Text style={[styles.missionTitle, { color: theme.colors.textPrimary }, rtlText]}>
              {recommendation ? `\u2066${recommendation.problemKey} · ${recommendation.name}\u2069`
                : t(recsQuery.isLoading ? 'train.loadingSuggestion' : recsQuery.isError ? 'train.suggestionError' : 'train.noSuggestion')}
            </Text>
            {recommendation ? <>
              <View style={[styles.recHeaderRow, rtlRow]}>
                {recommendation.rating !== null ? <PillBadge
                  label={t('train.problemDifficulty', { rating: formatNumber(recommendation.rating) })} tone="neutral" /> : null}
              </View>
              <Text style={[styles.recMeta, { color: theme.colors.textSecondary }, rtlText]}>
                {locale === 'ar' ? recommendation.reasonAr : recommendation.reasonEn}
              </Text>
              <RecommendationActions key={recommendation.problemKey} item={recommendation}/>
            </> : null}
            <View style={[styles.primaryCtaRow, rtlRow]}>
              <ActionButton testID="home-primary-cta" label={t('home.startTraining')}
                onPress={() => { triggerSelectionHaptic(); router.push('/(tabs)/train'); }}
                icon={<Target size={15} color={theme.colors.textOnAccent} />} style={{ flex: 1 }} />
              {recommendation ? <Pressable accessibilityRole="button" accessibilityLabel={t('common.openOnCf')}
                onPress={() => void Linking.openURL(recommendation.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                style={[styles.cfSquareBtn, { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.borderStrong }]}>
                <ExternalLink size={16} color={theme.colors.brandPrimary} />
              </Pressable> : null}
            </View>
          </SurfaceCard>
        ) : null}
            {/* 3. Training Goal & Current Streak */}
            <SurfaceCard>
              <SectionHeader
                title={t('home.dailyProgress')}
                actionLabel={t('analytics.viewCalendar')}
                onAction={() => router.push('/calendar' as never)}
              />

              <View style={[styles.tileRow, rtlRow]}>
                <StatTile
                  label={t('home.currentStreak')}
                  value={t('common.daysShort', { n: formatNumber(data.dailyProgress.currentStreak) })}
                  accentColor={theme.colors.brandSecondary}
                  sublabel={`${locale === 'ar' ? 'الأطول' : 'Best'}: ${t('common.daysShort', { n: data.dailyProgress.longestStreak })}`}
                />
                <StatTile
                  label={t('home.solvedToday')}
                  value={formatNumber(data.dailyProgress.solvedToday)}
                  accentColor={data.dailyProgress.solvedToday > 0 ? theme.colors.success : theme.colors.textPrimary}
                />
                <StatTile
                  label={t('home.activeDays')}
                  value={`${formatNumber(data.dailyProgress.activeDaysLast30)}/30`}
                  accentColor={theme.colors.accentCyan}
                />
              </View>

              <View style={styles.goalBlock}>
                <View style={[styles.goalHeader, rtlRow]}>
                  <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                    <Flame size={13} color={theme.colors.brandSecondary} />
                    <Text style={[styles.goalLabel, { color: theme.colors.textSecondary }]}>
                      {t('home.weeklyGoal')}
                    </Text>
                  </View>
                  <Text style={[styles.goalCount, { color: theme.colors.textPrimary }]}>
                    {data.dailyProgress.solvedThisWeek} / {data.dailyProgress.weeklyGoalTarget} ({data.dailyProgress.weeklyGoalPct}%)
                  </Text>
                </View>
                <View accessibilityRole="progressbar" accessibilityLabel={t('home.weeklyGoal')}
                  accessibilityValue={{ min: 0, max: 100, now: data.dailyProgress.weeklyGoalPct }}
                  style={[styles.progressRail, rtlRow]}>
                  {[5, 8, 11].map((height, step) => (
                    <View key={height} style={[styles.progressTrack, { height, backgroundColor: theme.colors.surfaceSubtle }]}>
                      <View style={[styles.progressFill, {
                        width: `${Math.max(0, Math.min(100, data.dailyProgress.weeklyGoalPct * 3 - step * 100))}%`,
                        backgroundColor: step === 2 ? theme.colors.brandSecondary : theme.colors.brandPrimary,
                      }]} />
                    </View>
                  ))}
                </View>
              </View>
            </SurfaceCard>

            {focus && focus.uniqueSolved > 0 ? (
              <SurfaceCard>
                <Text style={[TYPOGRAPHY.caption,rtlText,{color:theme.colors.textSecondary}]}>{t('train.priority')}</Text>
                <Text style={[TYPOGRAPHY.body,rtlText,{color:theme.colors.textPrimary,fontWeight:'700'}]}>
                  {localizeTopicTag(focus.tag,locale)} · {t('analytics.uniqueSolved')} {focus.uniqueSolved}
                </Text>
              </SurfaceCard>
            ) : null}
            {/* 4. Recent Contest Insight */}
            <SurfaceCard>
              <SectionHeader title={t('home.recentContestInsight')} />
              {latestContest ? (
                <Pressable
                  testID="home-recent-contest-card"
                  accessibilityRole="button"
                  onPress={() => {
                    triggerSelectionHaptic();
                    router.push(`/contest/${latestContest.contestId}` as never);
                  }}
                  style={({ pressed }) => [
                    styles.contestInsightBox,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <View style={[styles.recHeaderRow, rtlRow]}>
                    <PillBadge
                      label={
                        latestContest.analysisState === 'pending'
                          ? t('contests.phasePending')
                          : latestContest.analysisState === 'updated'
                            ? t('contests.phaseUpdated')
                            : t('contests.phaseReady')
                      }
                      tone={latestContest.analysisState === 'pending' ? 'warning' : 'success'}
                    />
                    {latestContest.userRatingDelta !== null ? (
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          fontVariant: ['tabular-nums'],
                          color: latestContest.userRatingDelta >= 0 ? theme.colors.success : theme.colors.danger,
                        }}
                      >
                        {`\u2066${latestContest.userRatingDelta >= 0 ? `+${latestContest.userRatingDelta}` : latestContest.userRatingDelta}\u2069`}
                      </Text>
                    ) : null}
                  </View>
                  <View style={[styles.recHeaderRow, rtlRow]}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.contestName, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                        {latestContest.contestName}
                      </Text>
                      <Text style={[styles.metaSmall, { color: theme.colors.textMuted }, rtlText]}>
                        {t('contests.solvedCountShort', { n: formatNumber(latestContest.solvedCount) })} ·{' '}
                        {t('contests.attemptedShort', { n: formatNumber(latestContest.attemptedUnsolvedCount) })}
                        {latestContest.startTimeSeconds
                          ? ` · ${formatDate(latestContest.startTimeSeconds)}`
                          : ''}
                      </Text>
                    </View>
                    <Chevron size={16} color={theme.colors.brandPrimary} />
                  </View>
                  {latestContest.errorSignals[0] ? (
                    <Text style={[styles.recMeta, { color: theme.colors.textSecondary }, rtlText]} numberOfLines={2}>
                      {locale === 'ar'
                        ? latestContest.errorSignals[0].detailAr
                        : latestContest.errorSignals[0].detailEn}
                    </Text>
                  ) : null}
                </Pressable>
              ) : (
                <Text style={[styles.recMeta, { color: theme.colors.textMuted }, rtlText]}>
                  {t('home.noContestInsightYet')}
                </Text>
              )}
            </SurfaceCard>

            {/* 5. Compact Interactive Rating Trajectory */}
            <SurfaceCard>
              <SectionHeader title={t('home.ratingEvolution')} />
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: showChart }}
                onPress={() => setShowChart(value => !value)} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={[TYPOGRAPHY.bodyStrong, { color: theme.colors.brandPrimary }, rtlText]}>
                  {t(showChart ? 'spectrum.hideRatingChart' : 'spectrum.showRatingChart')}
                </Text>
              </Pressable>
              {showChart ? <RatingChart
                data={data.performance.ratingSparkline}
                height={180}
                onOpenContest={(cid) => router.push(`/contest/${cid}` as never)}
              /> : null}
            </SurfaceCard>

            <ActionButton label={t('profile.achievements')} variant="secondary" wrapLabel
              icon={<Award size={17} color={theme.colors.brandSecondary} />}
              onPress={() => { triggerSelectionHaptic(); router.push('/achievements' as never); }}
            />
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  topHeader: { justifyContent: 'space-between', alignItems: 'center' },
  headerActions: { gap: SPACING.sm },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileRow: { justifyContent: 'space-between', alignItems: 'flex-start', gap: SPACING.md },
  profileIdentity: { flex: 1, gap: 5 },
  rankPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  rankPillText: { fontSize: 11, fontWeight: '700' },
  handleText: { ...TYPOGRAPHY.h1 },
  metaSmall: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  ratingHeroBox: { gap: 3 },
  ratingLabel: { ...TYPOGRAPHY.micro },
  ratingHeroValue: { ...TYPOGRAPHY.displayHero, fontVariant: ['tabular-nums'] },
  deltaBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
  },
  deltaText: { ...TYPOGRAPHY.micro, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tileRow: { gap: SPACING.sm },
  recHeaderRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  missionTitle: { ...TYPOGRAPHY.h3 },
  recMeta: { ...TYPOGRAPHY.caption },
  primaryCtaRow: { alignItems: 'center', gap: SPACING.sm, marginTop: 2 },
  cfSquareBtn: {
    width: 46,
    height: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalBlock: { gap: 7 },
  goalHeader: { justifyContent: 'space-between', alignItems: 'center' },
  goalLabel: { ...TYPOGRAPHY.caption },
  goalCount: { ...TYPOGRAPHY.caption, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressRail: { gap: SPACING.xs, alignItems: 'flex-end' },
  progressTrack: { flex: 1, borderRadius: RADII.pill, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: RADII.pill },
  contestInsightBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 6,
  },
  contestName: { ...TYPOGRAPHY.bodyStrong },
});
