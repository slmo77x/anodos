import React, { useMemo, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { keepLocalSnapshot } from '../../src/lib/local-query-placeholder';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { getRankByRating } from '@anodos/shared';
import { localizeTopicTag } from '@anodos/training';
import { getContestTiming, type ContestAnalysis, type ContestProblemOutcome } from '@anodos/contest-intel';
import { useTheme } from '../../src/providers/ThemeProvider';
import { ContestScheduleCard } from '../../src/components/ContestScheduleCard';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { localizeVerdict } from '../../src/i18n/translations';
import { createAndSaveFocusedTrainingPlan } from '../../src/local/focused-training';
import { triggerSelectionHaptic } from '../../src/lib/haptics';
import { ContestTimelineChart } from '../../src/components/charts/ContestTimelineChart';
import { DetailSheet } from '../../src/components/DetailSheet';
import {
  ActionButton,
  EmptyState,
  PillBadge,
  ScreenHeader,
  SectionHeader,
  StatTile,
  SurfaceCard,
  ToastBanner,
} from '../../src/components/UiPrimitives';

export default function ContestDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contestId = Number(id);
  const { theme, isLiveContest, publicContests } = useTheme();
  const live = isLiveContest(contestId);
  const scheduled = publicContests.find((contest) => contest.id === contestId);
  const upcoming = Boolean(scheduled && getContestTiming(scheduled,Date.now()) === 'upcoming');
  const { t, locale, rtlRow, rtlText, formatNumber, formatDate } = useI18n();
  const { activeHandle, timezone } = useAuth();
  const {
    repo,
    contestStore,
    contestSync,
    syncContestsNow,
    isContestSyncing,
    contestRevision,
    bumpTrainingRevision,
  } = useLocalCore();
  const router = useRouter();
  const qc = useQueryClient();

  const [selectedProblem, setSelectedProblem] = useState<ContestProblemOutcome | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const detailQuery = useQuery<ContestAnalysis | null>({
    queryKey: ['contest-detail-local', activeHandle, contestId, contestRevision],
    enabled: Boolean(!live && !upcoming && activeHandle && contestStore && Number.isFinite(contestId) && contestId > 0),
    placeholderData: keepLocalSnapshot(activeHandle, contestId),
    queryFn: async () => {
      let existing = await contestStore!.getContestAnalysis(activeHandle!, contestId);
      if (!existing && repo && contestSync) {
        await contestSync.analyzeFromLocalRepo(repo, activeHandle!, { maxContests: 40 });
        existing = await contestStore!.getContestAnalysis(activeHandle!, contestId);
      }
      return existing;
    },
  });

  const focusedPlanMutation = useMutation({
    mutationFn: async (topic: string) => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      return createAndSaveFocusedTrainingPlan({
        repo,
        contestStore,
        handle: activeHandle,
        topic,
        timezone,
        locale,
      });
    },
    onSuccess: (_plan, topic) => {
      setSelectedProblem(null);
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-plan-local'] });
      setToast(t('charts.focusedPlanCreated', { topic: localizeTopicTag(topic, locale) }));
      router.push('/(tabs)/train');
    },
  });

  const handleReSync = async () => {
    if (!Number.isFinite(contestId)) return;
    await syncContestsNow({ forceRefreshContestIds: [contestId], maxRemoteContestsPerPass: 1 }).catch(() => {});
    await detailQuery.refetch();
  };

  const data = detailQuery.data;

  const verdictRows = useMemo(() => {
    if (!data) return [];
    const vt = data.verdictTotals;
    const raw: Array<{ verdict: string; count: number }> = [
      { verdict: 'OK', count: vt.OK },
      { verdict: 'WRONG_ANSWER', count: vt.WA },
      { verdict: 'TIME_LIMIT_EXCEEDED', count: vt.TLE },
      { verdict: 'MEMORY_LIMIT_EXCEEDED', count: vt.MLE },
      { verdict: 'RUNTIME_ERROR', count: vt.RE },
      { verdict: 'COMPILATION_ERROR', count: vt.CE },
      { verdict: 'TESTING', count: vt.TESTING },
    ].filter((r) => r.count > 0);
    const total = Math.max(1, raw.reduce((s, r) => s + r.count, 0));
    return raw
      .map((r) => ({ ...r, pct: Math.round((r.count / total) * 100) }))
      .sort((a, b) => b.count - a.count);
  }, [data]);

  const getBandLabel = (band: ContestProblemOutcome['relativeBand']) => {
    if (band === 'easy') return t('contests.bandEasy');
    if (band === 'medium') return t('contests.bandMedium');
    if (band === 'hard') return t('contests.bandHard');
    return t('contests.bandUnrated');
  };

  const getVerdictColor = (verdict: string) => {
    if (verdict === 'OK') return theme.colors.verdictAc;
    if (verdict === 'WRONG_ANSWER') return theme.colors.verdictWa;
    if (verdict === 'TIME_LIMIT_EXCEEDED') return theme.colors.verdictTle;
    if (verdict === 'MEMORY_LIMIT_EXCEEDED') return theme.colors.verdictMle;
    if (verdict === 'RUNTIME_ERROR') return theme.colors.verdictRe;
    if (verdict === 'COMPILATION_ERROR') return theme.colors.verdictCe;
    return theme.colors.verdictPending;
  };

  const primaryWeakTopic =
    data?.recommendedNextTopics[0] ??
    data?.topicBreakdown.find((tb) => tb.attemptedUnsolved > 0)?.tag ??
    data?.problems.find((p) => p.status === 'attempted' && p.tags.length > 0)?.tags[0] ??
    null;

  if (scheduled && (live || upcoming)) return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader title={t(upcoming ? 'spectrum.upcoming' : 'spectrum.live')} onBack={() => router.back()} />
        <ContestScheduleCard contest={scheduled} />
        {live ? <Text style={[TYPOGRAPHY.body, { color: theme.colors.textSecondary }, rtlText]}>{t('spectrum.fairPlay')}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader
          title={t('contests.detailTitle')}
          subtitle={data?.contestName}
          onBack={() => router.back()}
          rightSlot={
            <Pressable
              testID="contest-detail-resync"
              accessibilityRole="button"
              accessibilityLabel={t('contests.reanalyzeBtn')}
              onPress={() => void handleReSync()}
              style={({ pressed }) => [
                styles.iconBtn,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed || isContestSyncing ? 0.65 : 1,
                },
              ]}
            >
              <RefreshCw size={16} color={theme.colors.brandPrimary} />
            </Pressable>
          }
        />

        {toast ? <ToastBanner message={toast} tone="success" onDismiss={() => setToast(null)} /> : null}

        {!data && !detailQuery.isLoading ? (
          <SurfaceCard>
            <EmptyState
              icon={<Trophy size={22} color={theme.colors.brandSecondary} />}
              title={t('contests.notFoundTitle')}
              subtitle={t('contests.notFoundSub')}
              actionLabel={t('contests.reanalyzeBtn')}
              onAction={() => void handleReSync()}
            />
          </SurfaceCard>
        ) : null}

        {data ? (
          <>
            {/* Preliminary Analysis Notice */}
            {data.isPreliminary ? (
              <View
                testID="contest-preliminary-banner"
                style={[
                  styles.prelimBanner,
                  rtlRow,
                  { backgroundColor: theme.colors.goldSurface, borderColor: theme.colors.goldBorder },
                ]}
              >
                <AlertTriangle size={16} color={theme.colors.brandSecondary} />
                <Text style={[styles.prelimText, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                  {t('contests.preliminaryBanner')}
                </Text>
              </View>
            ) : null}

            {/* Round Summary Hero Card */}
            <SurfaceCard variant="hero">
              <View style={[styles.badgeRow, rtlRow]}>
                <PillBadge
                  label={
                    data.analysisState === 'pending'
                      ? t('contests.phasePending')
                      : data.analysisState === 'updated'
                        ? t('contests.phaseUpdated')
                        : t('contests.phaseReady')
                  }
                  tone={
                    data.analysisState === 'pending'
                      ? 'warning'
                      : data.analysisState === 'updated'
                        ? 'cyan'
                        : 'success'
                  }
                />
                <PillBadge
                  label={
                    data.participationType === 'official'
                      ? t('contests.typeOfficial')
                      : data.participationType === 'virtual'
                        ? t('contests.typeVirtual')
                        : data.participationType === 'out_of_competition'
                          ? t('contests.typeOutOfComp')
                          : t('contests.typePractice')
                  }
                  tone="neutral"
                />
                {data.startTimeSeconds ? (
                  <Text style={[styles.metaLine, { color: theme.colors.textMuted }]}>
                    {formatDate(data.startTimeSeconds)}
                  </Text>
                ) : null}
              </View>

              <Text style={[styles.contestHeading, { color: theme.colors.textPrimary }, rtlText]}>
                {data.contestName}
              </Text>

              <View style={[styles.tileRow, rtlRow]}>
                <StatTile
                  label={t('analytics.bestRank')}
                  value={data.rank !== null ? `#${formatNumber(data.rank)}` : '—'}
                  accentColor={theme.colors.brandSecondary}
                />
                <StatTile
                  label={t('home.currentRating')}
                  value={
                    data.rated && data.newUserRating !== null
                      ? formatNumber(data.newUserRating)
                      : t('common.unrated')
                  }
                  sublabel={
                    data.rated && data.oldUserRating !== null && data.userRatingDelta !== null
                      ? `\u2066${data.oldUserRating} → ${data.newUserRating} (${data.userRatingDelta >= 0 ? `+${data.userRatingDelta}` : data.userRatingDelta})\u2069`
                      : undefined
                  }
                  accentColor={
                    data.userRatingDelta !== null
                      ? data.userRatingDelta >= 0
                        ? theme.colors.success
                        : theme.colors.danger
                      : theme.colors.textPrimary
                  }
                />
              </View>

              <View style={[styles.tileRow, rtlRow]}>
                <StatTile
                  label={t('contests.statusSolved')}
                  value={formatNumber(data.solvedCount)}
                  accentColor={theme.colors.verdictAc}
                />
                <StatTile
                  label={t('contests.statusAttempted')}
                  value={formatNumber(data.attemptedUnsolvedCount)}
                  accentColor={theme.colors.verdictWa}
                />
              </View>
              <View style={[styles.tileRow, rtlRow]}>
                <StatTile
                  label={t('contests.statusUnattempted')}
                  value={formatNumber(data.unattemptedCount)}
                />
                <StatTile
                  label={t('analytics.upsolved')}
                  value={formatNumber(data.upsolvedAfterCount)}
                  accentColor={theme.colors.brandPrimary}
                />
              </View>
            </SurfaceCard>

            {/* Interactive Contest Timeline Chart */}
            {data.problems.length > 0 ? (
              <SurfaceCard>
                <SectionHeader title={t('contests.timelineSection')} />
                <ContestTimelineChart
                  durationSeconds={data.durationSeconds}
                  problems={data.problems}
                  timeline={data.timeline}
                  selectedIndex={selectedProblem?.problemIndex ?? null}
                  onSelectProblem={(p) => setSelectedProblem(p)}
                />
              </SurfaceCard>
            ) : null}

            {/* Problem-by-Problem Breakdown */}
            <SurfaceCard>
              <SectionHeader title={t('contests.problemsSection')} />
              <View style={styles.listGap}>
                {data.problems.map((prob) => {
                  const diffColor =
                    prob.problemRating !== null
                      ? theme.mode === 'dark'
                        ? getRankByRating(prob.problemRating).hexDark
                        : getRankByRating(prob.problemRating).hexLight
                      : theme.colors.textMuted;
                  const StatusIcon =
                    prob.status === 'solved'
                      ? CheckCircle2
                      : prob.status === 'attempted'
                        ? XCircle
                        : Clock;
                  const statusColor =
                    prob.status === 'solved'
                      ? theme.colors.verdictAc
                      : prob.status === 'attempted'
                        ? theme.colors.verdictWa
                        : theme.colors.textMuted;
                  const solveMin = prob.acceptedRelSec !== null ? Math.round(prob.acceptedRelSec / 60) : null;

                  return (
                    <Pressable
                      key={prob.problemKey}
                      testID={`contest-problem-${prob.problemIndex}`}
                      accessibilityRole="button"
                      onPress={() => {
                        triggerSelectionHaptic();
                        setSelectedProblem(prob);
                      }}
                      style={({ pressed }) => [
                        styles.problemRow,
                        rtlRow,
                        {
                          backgroundColor: theme.colors.surfaceElevated,
                          borderColor: theme.colors.border,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <StatusIcon size={18} color={statusColor} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                          {`\u2066${prob.problemIndex} · ${prob.problemName}\u2069`}
                        </Text>
                        <Text style={[styles.metaLine, { color: theme.colors.textMuted }, rtlText]} numberOfLines={1}>
                          {prob.contestAttempts > 0
                            ? t('charts.attemptsShort', { n: prob.contestAttempts })
                            : t('contests.statusUnattempted')}
                          {solveMin !== null ? ` · ${t('contests.timelineMinutes', { n: `+${formatNumber(solveMin)}` })}` : ''}
                          {prob.upsolvedAfterContest ? ` · ${t('contests.upsolvedYes')}` : ''}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.diffPill,
                          { backgroundColor: `${diffColor}18`, borderColor: `${diffColor}44` },
                        ]}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: diffColor, fontVariant: ['tabular-nums'] }}>
                          {prob.problemRating ?? '—'}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </SurfaceCard>

            {/* Difficulty vs User Pre-Contest Level */}
            <SurfaceCard>
              <SectionHeader title={t('contests.difficultySection')} />
              <View style={[styles.tileRow, rtlRow]}>
                <StatTile
                  label={t('contests.preContestRating')}
                  value={
                    data.difficultyComparison.preContestUserRating !== null
                      ? formatNumber(data.difficultyComparison.preContestUserRating)
                      : '—'
                  }
                />
                <StatTile
                  label={t('contests.avgSolvedDiff')}
                  value={
                    data.difficultyComparison.avgSolvedDifficulty !== null
                      ? formatNumber(data.difficultyComparison.avgSolvedDifficulty)
                      : '—'
                  }
                  accentColor={theme.colors.verdictAc}
                />
                <StatTile
                  label={t('contests.avgFailedDiff')}
                  value={
                    data.difficultyComparison.avgFailedDifficulty !== null
                      ? formatNumber(data.difficultyComparison.avgFailedDifficulty)
                      : '—'
                  }
                  accentColor={theme.colors.verdictWa}
                />
              </View>
              {data.difficultyComparison.expectedSolves !== null ? (
                <Text style={[styles.metaLine, { color: theme.colors.textSecondary }, rtlText]}>
                  {t('contests.expectedVsActual')}: {data.difficultyComparison.expectedSolves.toFixed(1)} →{' '}
                  {data.difficultyComparison.actualSolves}
                </Text>
              ) : null}
            </SurfaceCard>

            {/* Contest Verdict Breakdown */}
            {verdictRows.length > 0 ? (
              <SurfaceCard>
                <SectionHeader title={t('contests.verdictsSection')} />
                <View style={styles.listGap}>
                  {verdictRows.map((v) => (
                    <View key={v.verdict} style={{ gap: 4 }}>
                      <View style={[styles.rowBetween, rtlRow]}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }]}>
                          {localizeVerdict(v.verdict, locale)}
                        </Text>
                        <Text style={[styles.metaLine, { color: theme.colors.textSecondary }]}>
                          {formatNumber(v.count)} ({v.pct}%)
                        </Text>
                      </View>
                      <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceSubtle }]}>
                        <View
                          style={[
                            styles.barFill,
                            { width: `${Math.max(4, v.pct)}%`, backgroundColor: getVerdictColor(v.verdict) },
                          ]}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              </SurfaceCard>
            ) : null}

            {/* Topic Breakdown in Round */}
            {data.topicBreakdown.length > 0 ? (
              <SurfaceCard>
                <SectionHeader title={t('contests.topicsSection')} />
                <View style={styles.listGap}>
                  {data.topicBreakdown.slice(0, 8).map((tb) => (
                    <View
                      key={tb.tag}
                      style={[
                        styles.topicRow,
                        rtlRow,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                          {localizeTopicTag(tb.tag, locale)}
                        </Text>
                        <Text style={[styles.metaLine, { color: theme.colors.textMuted }, rtlText]}>
                          {t('contests.solvedCountShort', { n: tb.solved })} · {t('contests.attemptedShort', { n: tb.attemptedUnsolved })}
                          {tb.avgProblemRating ? ` · ${t('analytics.avgPrefix', { avg: tb.avgProblemRating })}` : ''}
                        </Text>
                      </View>
                      <PillBadge
                        label={tb.attemptedUnsolved > 0 ? t('contests.statusAttempted') : t('contests.statusSolved')}
                        tone={tb.attemptedUnsolved > 0 ? 'warning' : 'success'}
                      />
                    </View>
                  ))}
                </View>
              </SurfaceCard>
            ) : null}

            {/* Observed Error Patterns (Evidence-Only with Explicit Telemetry Disclaimer) */}
            {data.errorSignals.length > 0 ? (
              <SurfaceCard>
                <SectionHeader title={t('contests.errorsSection')} />
                <View style={styles.listGap}>
                  {data.errorSignals.map((sig) => (
                    <View
                      key={sig.code}
                      style={[
                        styles.errorCard,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <View style={[styles.rowBetween, rtlRow]}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                          {locale === 'ar' ? sig.titleAr : sig.titleEn}
                        </Text>
                        <PillBadge
                          label={String(sig.count)}
                          tone={sig.severity === 'high' ? 'danger' : sig.severity === 'medium' ? 'warning' : 'neutral'}
                        />
                      </View>
                      <Text style={[styles.metaLine, { color: theme.colors.textSecondary }, rtlText]}>
                        {locale === 'ar' ? sig.detailAr : sig.detailEn}
                      </Text>
                      <Text style={[styles.disclaimerLine, { color: theme.colors.textMuted }, rtlText]}>
                        {locale === 'ar' ? sig.telemetryDisclaimerAr : sig.telemetryDisclaimerEn}
                      </Text>
                    </View>
                  ))}
                </View>
              </SurfaceCard>
            ) : null}

            {/* Missing / Preliminary Telemetry Notes */}
            {(locale === 'ar' ? data.missingDataNotesAr : data.missingDataNotesEn).length > 0 ? (
              <SurfaceCard variant="subtle">
                <SectionHeader title={t('contests.missingDataTitle')} />
                {(locale === 'ar' ? data.missingDataNotesAr : data.missingDataNotesEn).map((note, idx) => (
                  <Text key={idx} style={[styles.metaLine, { color: theme.colors.textSecondary }, rtlText]}>
                    • {note}
                  </Text>
                ))}
              </SurfaceCard>
            ) : null}

            {/* Post-Contest Review Summary & Focused Training Action */}
            <SurfaceCard variant="gold">
              <SectionHeader title={t('contests.reviewSection')} />
              <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                {locale === 'ar' ? data.reviewHeadlineAr : data.reviewHeadlineEn}
              </Text>
              <Text style={[styles.metaLine, { color: theme.colors.textSecondary }, rtlText]}>
                {locale === 'ar' ? data.reviewSummaryAr : data.reviewSummaryEn}
              </Text>
              {primaryWeakTopic ? (
                <ActionButton
                  testID="contest-detail-start-focused"
                  label={`${t('charts.startFocusedTraining')} — ${localizeTopicTag(primaryWeakTopic, locale)}`}
                  onPress={() => focusedPlanMutation.mutate(primaryWeakTopic)}
                  loading={focusedPlanMutation.isPending}
                  variant="primary"
                  icon={<Target size={15} color={theme.colors.textOnAccent} />}
                />
              ) : null}
            </SurfaceCard>
          </>
        ) : null}
      </ScrollView>

      {/* Problem Inspection Detail Sheet */}
      <DetailSheet
        testID="contest-problem-detail-sheet"
        visible={selectedProblem !== null}
        onClose={() => setSelectedProblem(null)}
        title={
          selectedProblem
            ? t('contests.problemDetailTitle', {
                index: selectedProblem.problemIndex,
                name: selectedProblem.problemName,
              })
            : ''
        }
        subtitle={
          selectedProblem
            ? `${selectedProblem.problemRating ?? t('common.unrated')} · ${getBandLabel(selectedProblem.relativeBand)}`
            : undefined
        }
        footer={
          selectedProblem ? (
            <View style={{ gap: SPACING.sm }}>
              <ActionButton
                label={t('common.openOnCf')}
                onPress={() => void Linking.openURL(selectedProblem.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                variant="primary"
                trailingIcon={<ExternalLink size={14} color={theme.colors.textOnAccent} />}
              />
              {selectedProblem.tags.length > 0 ? (
                <ActionButton
                  label={`${t('charts.startFocusedTraining')} (${localizeTopicTag(selectedProblem.tags[0]!, locale)})`}
                  onPress={() => focusedPlanMutation.mutate(selectedProblem.tags[0]!)}
                  loading={focusedPlanMutation.isPending}
                  variant="secondary"
                  icon={<Target size={14} color={theme.colors.brandPrimary} />}
                />
              ) : null}
            </View>
          ) : undefined
        }
      >
        {selectedProblem ? (
          <>
            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('contests.problemAttempts')}
                value={formatNumber(selectedProblem.contestAttempts)}
              />
              <StatTile
                label={t('contests.problemSolveTime')}
                value={
                  selectedProblem.acceptedRelSec !== null
                    ? t('contests.timelineMinutes', { n: `+${formatNumber(Math.round(selectedProblem.acceptedRelSec / 60))}` })
                    : '—'
                }
                accentColor={theme.colors.brandPrimary}
              />
            </View>

            {selectedProblem.tags.length > 0 ? (
              <View style={[styles.badgeRow, rtlRow]}>
                {selectedProblem.tags.map((tg: string) => (
                  <PillBadge key={tg} label={localizeTopicTag(tg, locale)} tone="neutral" />
                ))}
              </View>
            ) : null}

            {selectedProblem.practiceAttemptsAfter > 0 || selectedProblem.upsolvedAfterContest ? (
              <View
                style={[
                  styles.practiceBox,
                  { backgroundColor: theme.colors.accentPrimaryMuted, borderColor: theme.colors.heroBorder },
                ]}
              >
                <Text style={[styles.rowTitle, { color: theme.colors.brandPrimary }, rtlText]}>
                  {t('contests.problemPracticeAfter')}:{' '}
                  {selectedProblem.upsolvedAfterContest
                    ? t('contests.upsolvedYes')
                    : t('charts.attemptsShort', { n: selectedProblem.practiceAttemptsAfter })}
                </Text>
              </View>
            ) : null}

            {selectedProblem.submissionsTimeline.length > 0 ? (
              <View style={styles.listGap}>
                {selectedProblem.submissionsTimeline.map((sub) => (
                  <View
                    key={sub.cfSubmissionId}
                    style={[
                      styles.subRow,
                      rtlRow,
                      { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                    ]}
                  >
                    <Text style={[styles.rowTitle, { color: getVerdictColor(sub.verdict) }]}>
                      {localizeVerdict(sub.verdict, locale)}
                    </Text>
                    <Text style={[styles.metaLine, { color: theme.colors.textMuted }]}>
                      {sub.relativeTimeSeconds !== null
                        ? t('contests.timelineMinutes', { n: `+${formatNumber(Math.round(sub.relativeTimeSeconds / 60))}` })
                        : '—'}
                      {sub.passedTestCount !== null ? ` · #${sub.passedTestCount}` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </DetailSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prelimBanner: {
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  prelimText: { ...TYPOGRAPHY.caption },
  badgeRow: { flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  contestHeading: { ...TYPOGRAPHY.h2 },
  tileRow: { gap: SPACING.sm },
  listGap: { gap: SPACING.sm },
  problemRow: {
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  rowBetween: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  rowTitle: { ...TYPOGRAPHY.bodyStrong },
  metaLine: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  diffPill: {
    minWidth: 48,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RADII.sm,
    borderWidth: 1,
  },
  barTrack: { height: 7, borderRadius: RADII.pill, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: RADII.pill },
  topicRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  errorCard: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 5,
  },
  disclaimerLine: { fontSize: 10.5, fontStyle: 'italic', lineHeight: 15 },
  practiceBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
  },
  subRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
  },
});
