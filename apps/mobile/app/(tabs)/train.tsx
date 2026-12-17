import {sessionNow} from '../../src/lib/session-clock';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { keepLocalSnapshot } from '../../src/lib/local-query-placeholder';
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Play,
  RefreshCw,
  Sparkles,
  Target,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { getRankByRating } from '@anodos/shared';
import {
  computeTimerSnapshot,
  localizePlanItemReason,
  localizePlanSummary,
  localizeTopicTag,
  type CoachInsightResult,
} from '@anodos/training';
import {RecommendationActions, AttemptReview} from '../../src/components/RecommendationActions';
import {
  recordFeedbackAndUpdateLocalMl,
  type MlRecommendedProblem,
} from '@anodos/ml';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useCoachRecommendations } from '../../src/hooks/useCoachRecommendations';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { localizeSessionTitle, localizeSessionStatus } from '../../src/i18n/translations';
import { scheduleAfterIdle } from '../../src/lib/schedule-idle';
import { ArchitecturalPattern } from '../../src/components/ArchitecturalPattern';
import {
  ActionButton,
  EmptyState,
  PillBadge,
  SectionHeader,
  SegmentedControl,
  SurfaceCard,
  ToastBanner,
} from '../../src/components/UiPrimitives';

type TrainTab = 'coach' | 'explorer' | 'sessions';

const FOCUS_TOPICS = ['dp', 'graphs', 'greedy', 'binary search', 'math', 'data structures', 'strings', 'trees'];

interface WeeklyPlanPayload {
  plan: {
    id: string;
    weekStartDate: string;
    weekEndDate: string;
    status: string;
    summaryNote: string;
    completedItems: number;
    totalItems: number;
    items: Array<{
      id: string;
      dayIndex: number;
      scheduledDate: string;
      problemKey: string;
      problemName: string;
      problemRating: number | null;
      tags: string[];
      itemType: string;
      reason: string;
      status: string;
      url: string;
    }>;
  } | null;
}

export default function TrainScreen() {
  const { theme, canRecommendProblem } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const { activeHandle, timezone } = useAuth();
  const {
    repo,
    syncHandleNow,
    syncCatalogIfNeeded,
    bumpTrainingRevision,
    bumpDataRevision,
    cfDataRevision,
    trainingRevision,
  } = useLocalCore();
  const router = useRouter();
  const [showMoreProblems, setShowMoreProblems] = useState(false);
  const qc = useQueryClient();

  const [tab, setTab] = useState<TrainTab>('coach');
  const [searchQ, setSearchQ] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [ratingBand, setRatingBand] = useState<[number, number] | null>(null);
  const [explorerFilter, setExplorerFilter] = useState<'recommended' | 'all' | 'saved'>('recommended');

  // Goal Editor State
  const [showGoalEditor, setShowGoalEditor] = useState(false);
  const [targetRating, setTargetRating] = useState('');
  const [dailyMinutes, setDailyMinutes] = useState('60');
  const [weeklyTarget, setWeeklyTarget] = useState('10');
  const [minDiff, setMinDiff] = useState('1300');
  const [maxDiff, setMaxDiff] = useState('1700');
  const [selectedWeakTopics, setSelectedWeakTopics] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [expandedPlanItem,setExpandedPlanItem]=useState<string|null>(null);
  const [showCoachDetails, setShowCoachDetails] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Warm the local problem catalog strictly in background — NEVER block Train or Coach rendering!
  useEffect(() => {
    if (!repo) return;
    const task = scheduleAfterIdle(() => {
      void syncCatalogIfNeeded(false).catch(() => {});
    }, 120);
    return () => task.cancel();
  }, [repo, syncCatalogIfNeeded]);

  const recsQuery = useCoachRecommendations(tab !== 'explorer' || explorerFilter === 'recommended');
  const recommendations = (recsQuery.data?.items ?? []).filter((problem) => canRecommendProblem(problem.problemKey));

  const insightQuery = useQuery<{ insight: CoachInsightResult }>({
    queryKey: ['coach-insight-local', activeHandle, timezone, cfDataRevision, trainingRevision],
    enabled: Boolean(activeHandle && repo && tab === 'coach'),
    placeholderData: keepLocalSnapshot(activeHandle, timezone),
    queryFn: async () => ({
      insight: await repo!.getLocalCoachInsight(activeHandle!, timezone),
    }),
  });

  const planQuery = useQuery<WeeklyPlanPayload>({
    queryKey: ['training-plan-local', activeHandle, cfDataRevision, trainingRevision],
    enabled: Boolean(activeHandle && repo && tab === 'coach'),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: async () => ({
      plan: await repo!.getActiveWeeklyPlan(activeHandle!),
    }),
  });

  const catalogQuery = useQuery<{
    total: number;
    items: Array<{ problemKey: string; name: string; rating: number | null; tags: string[]; solvedCount: number; url: string }>;
  }>({
    queryKey: ['cf-catalog-local', searchQ, selectedTag, ratingBand, trainingRevision],
    enabled: Boolean(repo) && tab === 'explorer' && explorerFilter === 'all',
    placeholderData: keepPreviousData,
    queryFn: async () => {
      return repo!.queryCatalog({
        q: searchQ.trim() || undefined,
        tag: selectedTag || undefined,
        minRating: ratingBand?.[0],
        maxRating: ratingBand?.[1],
        limit: 40,
      });
    },
  });

  const savedQuery = useQuery<{
    items: Array<{ problemKey: string; problemName: string; problemRating: number | null; tags: string[]; url: string }>;
  }>({
    queryKey: ['training-saved-local', activeHandle, trainingRevision],
    enabled: Boolean(activeHandle && repo && tab === 'explorer' && explorerFilter === 'saved'),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: async () => ({ items: await repo!.listSavedProblems(activeHandle!) }),
  });

  const sessionsQuery = useQuery<{
    items: Array<{
      id: string;
      title: string;
      status: string;
      recordedDurationSec: number;
      targetDurationSec: number;
      solvedKeys: string[];
      problemQueue: Array<{ problemKey: string; solved: boolean }>;
      createdAt: string;
    }>;
  }>({
    queryKey: ['training-sessions-local', activeHandle, trainingRevision],
    enabled: Boolean(activeHandle && repo && tab === 'sessions'),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: async () => {
      const list = await repo!.listPracticeSessions(activeHandle!);
      return {
        items: list.map((s) => {
          const snap = computeTimerSnapshot(s, sessionNow());
          return {
            id: s.id,
            title: s.title,
            status: s.status,
            recordedDurationSec: snap.recordedDurationSec,
            targetDurationSec: s.targetDurationSec,
            solvedKeys: s.solvedKeys,
            problemQueue: s.problemQueue,
            createdAt: new Date(s.startedAtMs).toISOString(),
          };
        }),
      };
    },
  });

  const goal = useQuery({
    queryKey:['personal-goal',activeHandle,trainingRevision], enabled:Boolean(repo && activeHandle),
    queryFn:()=>repo!.getGoal(activeHandle!),
  });
  useEffect(()=>{
    if(showGoalEditor) return;
    const value=goal.data;
    setTargetRating(value ? String(value.targetRating) : '');
    setDailyMinutes(String(value?.dailyMinutes ?? 60));
    setWeeklyTarget(String(value?.weeklySolveTarget ?? 10));
    setMinDiff(String(value?.preferredMinRating ?? 800));
    setMaxDiff(String(value?.preferredMaxRating ?? 3500));
    setSelectedWeakTopics(value?.weakTopics ?? []);
  },[goal.data,showGoalEditor,activeHandle]);
  const saveGoalMutation = useMutation({
    mutationFn: async () => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      if (![targetRating,dailyMinutes,weeklyTarget,minDiff,maxDiff].every(s=>/^\d+$/.test(s)) ||
        +targetRating<800 || +targetRating>4000 || +dailyMinutes<5 || +dailyMinutes>480 || +weeklyTarget<1 ||
        +weeklyTarget>100 || +minDiff<800 || +maxDiff>3500 || +minDiff>+maxDiff) throw new Error(t('train.badGoal'));
      return repo.saveGoal(activeHandle, {
        targetRating: Number(targetRating),
        dailyMinutes: Number(dailyMinutes) || 60,
        trainingDays: goal.data?.trainingDays ?? [1, 2, 3, 4, 5],
        weakTopics: selectedWeakTopics,
        preferredMinRating: Number(minDiff) || 1200,
        preferredMaxRating: Number(maxDiff) || 1600,
        contestPrepGoal: goal.data?.contestPrepGoal ?? '',
        weeklySolveTarget: Number(weeklyTarget) || 10,
      });
    },
    onError: ()=>setActionError(t('train.badGoal')),
    onSuccess: () => {
      setActionError(null);
      setShowGoalEditor(false);
      setFeedback(t('train.goalSaved'));
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-recs-local-v4'] });
      qc.invalidateQueries({ queryKey: ['coach-insight-local'] });
      qc.invalidateQueries({ queryKey: ['dashboard-local'] });
    },
  });

  const generatePlanMutation = useMutation({
    mutationFn: async () => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      const plan = await repo.generateAndSaveWeeklyPlan(activeHandle,timezone,Date.now(),recommendations);
      for(const item of recommendations.filter(p=>plan.items.some(i=>i.problemKey===p.problemKey)))
        await repo.rememberPick(activeHandle,item);
      return plan;
    },
    onError:()=>setActionError(t('train.noSuggestion')),
    onSuccess: () => {
      setFeedback(t('train.planGenerated'));
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-plan-local'] });
      qc.invalidateQueries({ queryKey: ['dashboard-local'] });
    },
  });

  const verifyPlanMutation = useMutation({
    mutationFn: async () => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      const sync = await syncHandleNow(activeHandle, true);
      if(!sync?.ok || sync.staleFallback || !sync.backfillComplete) throw new Error();
      return repo.reconcileWeeklyPlan(activeHandle);
    },
    onError:()=>setActionError(locale==='ar'?'تعذّر تحديث الخطة. احتفظنا بتقدّمك السابق.':'Could not refresh the plan. Your saved progress is safe.'),
    onSuccess: (res) => {
      setFeedback(
        res.newlyVerified.length > 0
          ? t('train.planVerifiedNew', { n: res.newlyVerified.length })
          : t('train.planVerifiedSynced'),
      );
      bumpDataRevision();
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-plan-local'] });
    },
  });

  const startSessionMutation = useMutation({
    mutationFn: async (opts: { durationSec: number; problemKeys: string[]; title: string }) => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      for(const item of recommendations.filter(r=>opts.problemKeys.includes(r.problemKey))) await repo.rememberPick(activeHandle,item);
      const session = await repo.startPracticeSession(activeHandle, {
        title: opts.title,
        targetDurationSec: opts.durationSec,
        problemKeys: opts.problemKeys,
      }, sessionNow());
      return { session };
    },
    onSuccess: (res) => {
      bumpTrainingRevision();
      qc.invalidateQueries({ queryKey: ['training-sessions-local'] });
      router.push(`/practice/${res.session.id}` as never);
    },
    onError: () => setActionError(t('train.sessionStartFailed')),
  });

  const saveBookmarkMutation = useMutation({
    mutationFn: async (p: {
      problemKey: string;
      problemName: string;
      problemRating: number | null;
      tags: string[];
      featureVector?: number[];
    }) => {
      if (!repo || !activeHandle) throw new Error(t('train.selectHandleFirst'));
      await repo.saveProblemBookmark(activeHandle, p);
      return recordFeedbackAndUpdateLocalMl(repo, {
        handle: activeHandle,
        problemKey: p.problemKey,
        problemRating: p.problemRating,
        tags: p.tags,
        eventType: 'bookmarked',
        featureVector: p.featureVector,
      });
    },
    onSuccess: () => {
      setFeedback(t('train.bookmarkSaved'));
      bumpDataRevision();
      qc.invalidateQueries({ queryKey: ['training-saved-local'] });
      qc.invalidateQueries({ queryKey: ['training-recs-local-v4'] });
      qc.invalidateQueries({ queryKey: ['ml-model-state-local'] });
    },
  });

  const toggleWeakTopic = (tag: string) => {
    setSelectedWeakTopics((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  };

  const getItemTypeMeta = (itemType: string) => {
    if (itemType === 'review') return { label: t('train.itemReview'), tone: 'warning' as const };
    if (itemType === 'stretch') return { label: t('train.itemStretch'), tone: 'gold' as const };
    return { label: t('train.itemMission'), tone: 'accent' as const };
  };

  const insight = insightQuery.data?.insight;
  const coachHeadline = insight ? (locale === 'ar' && insight.headlineAr ? insight.headlineAr : insight.headline) : '';
  const coachSummary = insight ? (locale === 'ar' && insight.summaryAr ? insight.summaryAr : insight.summary) : '';
  const coachActions = insight ? (locale === 'ar' && insight.actionItemsAr ? insight.actionItemsAr : insight.actionItems) : [];
  const nextProblem = recommendations[0];

  const activePlan = planQuery.data?.plan;
  const planPct =
    activePlan && activePlan.totalItems > 0
      ? Math.round((activePlan.completedItems / activePlan.totalItems) * 100)
      : 0;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <Text style={[styles.title, { color: theme.colors.textPrimary }, rtlText]}>{t('train.title')}</Text>

        <SegmentedControl<TrainTab>
          value={tab}
          onChange={setTab}
          options={[
            { key: 'coach', label: t('train.coach') },
            { key: 'explorer', label: t('train.explorer') },
            { key: 'sessions', label: t('train.sessions') },
          ]}
        />

        {feedback ? (
          <ToastBanner message={feedback} tone="success" onDismiss={() => setFeedback(null)} />
        ) : null}

        {actionError ? (
          <ToastBanner message={actionError} tone="danger" onDismiss={() => setActionError(null)} />
        ) : null}

        {/* Coach and weekly plan */}
        {tab === 'coach' ? (
          <>

            <AttemptReview />
            <SurfaceCard variant="hero">
              <ArchitecturalPattern variant="hero" />
              <Text style={[styles.plainLabel, { color: theme.colors.brandPrimary }, rtlText]}>
                {t('train.coachToday')}
              </Text>
              {nextProblem ? (
                <>
                  <Text accessibilityRole="header" style={[styles.coachTitle, { color: theme.colors.textPrimary }, rtlText]}>
                    {`\u2066${nextProblem.problemKey} · ${nextProblem.name}\u2069`}
                  </Text>
                  <View style={[styles.badgeRow, rtlRow]}>
                    {nextProblem.rating !== null ? (
                      <PillBadge label={t('train.problemDifficulty', { rating: formatNumber(nextProblem.rating) })} tone="neutral" />
                    ) : null}
                  </View>
                  <Text style={[styles.bodyText, { color: theme.colors.textSecondary }, rtlText]}>
                    {locale === 'ar' ? nextProblem.reasonAr : nextProblem.reasonEn}
                  </Text>
                  <RecommendationActions key={nextProblem.problemKey} item={nextProblem}/>
                  <ActionButton
                    testID="coach-primary-problem"
                    label={t('train.openTodayProblem')}
                    onPress={() => {
                      void Linking.openURL(nextProblem.url).catch(() => setActionError(t('train.problemLinkError')));
                    }}
                    icon={<ExternalLink size={16} color={theme.colors.textOnAccent} />}
                    variant="primary"
                  />
                </>
              ) : (
                <View style={[styles.coachHeadRow, rtlRow]}>
                  {recsQuery.isLoading ? <ActivityIndicator color={theme.colors.brandPrimary} /> : null}
                  <Text accessibilityLiveRegion="polite" style={[styles.bodyText, { color: theme.colors.textSecondary }, rtlText]}>
                    {recsQuery.isLoading ? t('train.loadingSuggestion') : recsQuery.isError
                      ? t('train.suggestionError') : t('train.noSuggestion')}
                  </Text>
                </View>
              )}

              {coachHeadline || activePlan ? (
                <View style={[styles.coachFocus, { borderTopColor: theme.colors.border }]}>
                  {coachHeadline ? (
                    <Text style={[styles.bodyText, { color: theme.colors.textPrimary }, rtlText]}>{coachHeadline}</Text>
                  ) : null}
                  {activePlan ? (
                    <Text style={[styles.microNote, { color: theme.colors.textSecondary }, rtlText]}>
                      {t('train.verifiedProgress', { done: activePlan.completedItems, total: activePlan.totalItems })}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {insight ? (
                <>
                  <Pressable
                    testID="coach-details-toggle"
                    accessibilityRole="button"
                    accessibilityState={{ expanded: showCoachDetails }}
                    onPress={() => setShowCoachDetails((value) => !value)}
                    style={[styles.coachDetails, rtlRow]}
                  >
                    <Text style={{ ...TYPOGRAPHY.caption, color: theme.colors.brandPrimary, fontWeight: '700' }}>
                      {showCoachDetails ? t('train.advancedMlToggleHide') : t('train.coachContext')}
                    </Text>
                    {showCoachDetails ? <ChevronUp size={16} color={theme.colors.textMuted} /> :
                      <ChevronDown size={16} color={theme.colors.textMuted} />}
                  </Pressable>
                  {showCoachDetails ? (
                    <View style={styles.listGap}>
                      <Text style={[styles.plainLabel, { color: theme.colors.brandPrimary }, rtlText]}>
                        {t('train.whatNoticedLabel')}
                      </Text>
                      <Text style={[styles.bodyText, { color: theme.colors.textSecondary }, rtlText]}>{coachSummary}</Text>
                      {coachActions[0] ? (
                        <Text style={[styles.bodyText, { color: theme.colors.textSecondary }, rtlText]}>{coachActions[0]}</Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}
            </SurfaceCard>

            {/* Weekly Training Plan Card — 100% Local-First */}
            <SurfaceCard>
              <SectionHeader
                title={t('train.weeklyPlanTitle')}
                actionLabel={showGoalEditor ? t('common.close') : t('train.configureGoal')}
                onAction={() => setShowGoalEditor((v) => !v)}
                showChevron={false}
              />

              {goal.data && !showGoalEditor ? <Text style={[styles.bodyText,rtlText,{color:theme.colors.textPrimary}]}>
                {t('train.personalGoal')} · {goal.data.targetRating}
              </Text> : null}
              {showGoalEditor ? (
                <View style={[styles.goalForm, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}>
                  <View style={[styles.inputGrid, rtlRow]}>
                    <View style={styles.inputCol}>
                      <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                        {t('train.targetRating')}
                      </Text>
                      <TextInput
                        value={targetRating}
                        onChangeText={setTargetRating}
                        keyboardType="number-pad"
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.borderStrong,
                            color: theme.colors.textPrimary,
                            textAlign: isRTL ? 'right' : 'left',
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.inputCol}>
                      <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                        {t('train.dailyMinutes')}
                      </Text>
                      <TextInput
                        value={dailyMinutes}
                        onChangeText={setDailyMinutes}
                        keyboardType="number-pad"
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.borderStrong,
                            color: theme.colors.textPrimary,
                            textAlign: isRTL ? 'right' : 'left',
                          },
                        ]}
                      />
                    </View>
                  </View>

                  <View style={[styles.inputGrid, rtlRow]}>
                    <View style={styles.inputCol}>
                      <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                        {t('train.minDiff')}
                      </Text>
                      <TextInput
                        value={minDiff}
                        onChangeText={setMinDiff}
                        keyboardType="number-pad"
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.borderStrong,
                            color: theme.colors.textPrimary,
                            textAlign: isRTL ? 'right' : 'left',
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.inputCol}>
                      <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                        {t('train.maxDiff')}
                      </Text>
                      <TextInput
                        value={maxDiff}
                        onChangeText={setMaxDiff}
                        keyboardType="number-pad"
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.borderStrong,
                            color: theme.colors.textPrimary,
                            textAlign: isRTL ? 'right' : 'left',
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.inputCol}>
                      <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                        {t('train.weeklyTarget')}
                      </Text>
                      <TextInput
                        value={weeklyTarget}
                        onChangeText={setWeeklyTarget}
                        keyboardType="number-pad"
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.borderStrong,
                            color: theme.colors.textPrimary,
                            textAlign: isRTL ? 'right' : 'left',
                          },
                        ]}
                      />
                    </View>
                  </View>

                  <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                    {t('train.weakTopics')}
                  </Text>
                  <View style={[styles.chipWrap, rtlRow]}>
                    {FOCUS_TOPICS.map((tag) => {
                      const active = selectedWeakTopics.includes(tag);
                      return (
                        <Pressable
                          key={tag}
                          onPress={() => toggleWeakTopic(tag)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surfaceSubtle,
                              borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                            },
                          ]}
                        >
                          <Text style={{ color: active ? theme.colors.textOnAccent : theme.colors.textSecondary, fontSize: 11.5, fontWeight: '600' }}>
                            {localizeTopicTag(tag, locale)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {goal.data ? <ActionButton variant="secondary" label={t('train.clearGoal')} onPress={()=>{
                    if(repo && activeHandle) void repo.clearGoal(activeHandle).then(()=>{
                      setShowGoalEditor(false); bumpTrainingRevision(); void qc.invalidateQueries({queryKey:['dashboard-local']});
                    }).catch(()=>setActionError(t('common.errorGeneric')));
                  }}/> : null}
                  <ActionButton
                    testID="save-goal-btn"
                    label={t('common.save')}
                    onPress={() => saveGoalMutation.mutate()}
                    loading={saveGoalMutation.isPending}
                    variant="primary"
                  />
                </View>
              ) : null}

              <View style={[styles.btnRow, rtlRow]}>
                <ActionButton
                  testID="generate-plan-btn"
                  disabled={!recommendations.length}
                  label={t('train.generatePlan')}
                  onPress={() => generatePlanMutation.mutate()}
                  loading={generatePlanMutation.isPending}
                  variant="primary"
                  icon={<Target size={15} color={theme.colors.textOnAccent} />}
                  style={{ flex: 1 }}
                />
                {activePlan ? (
                  <ActionButton
                    testID="verify-plan-btn"
                    label={t('train.reverifyPlan')}
                    onPress={() => verifyPlanMutation.mutate()}
                    loading={verifyPlanMutation.isPending}
                    variant="secondary"
                    icon={<RefreshCw size={14} color={theme.colors.accentAzure} />}
                  />
                ) : null}
              </View>

              {activePlan ? (
                <View style={styles.listGap}>
                  {/* Plan Progress Bar */}
                  <View style={{ gap: 6 }}>
                    <View style={[styles.problemTop, rtlRow]}>
                      <Text style={[styles.microNote, { color: theme.colors.textSecondary }]}>
                        {`\u2066${activePlan.weekStartDate} → ${activePlan.weekEndDate}\u2069`}
                      </Text>
                      <Text style={[styles.microNote, { color: theme.colors.accentAzure, fontWeight: '700' }]}>
                        {t('train.verifiedProgress', {
                          done: activePlan.completedItems,
                          total: activePlan.totalItems,
                        })}
                      </Text>
                    </View>
                    <View style={[styles.progressTrack, { backgroundColor: theme.colors.surfaceSubtle }]}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${Math.max(planPct, 2)}%`,
                            backgroundColor: planPct >= 100 ? theme.colors.success : theme.colors.accentAzure,
                          },
                        ]}
                      />
                    </View>
                    <Text style={[styles.microNote, { color: theme.colors.textMuted }, rtlText]}>
                      {localizePlanSummary(activePlan.summaryNote, activePlan, locale)}
                    </Text>
                  </View>

                  {activePlan.items.filter((item) => canRecommendProblem(item.problemKey)).map((item) => {
                    const typeMeta = getItemTypeMeta(item.itemType);
                    const diffColor =
                      item.problemRating !== null
                        ? theme.mode === 'dark'
                          ? getRankByRating(item.problemRating).hexDark
                          : getRankByRating(item.problemRating).hexLight
                        : theme.colors.textMuted;

                    return (
                      <View
                        key={item.id}
                        style={[
                          styles.problemCard,
                          { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                        ]}
                      >
                        <View style={[styles.problemTop, rtlRow]}>
                          <View style={{ flex: 1, gap: 4 }}>
                            <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                              {`\u2066${item.problemKey} · ${item.problemName}\u2069`}
                            </Text>
                            <View style={[styles.badgeRow, rtlRow]}>
                              <PillBadge label={typeMeta.label} tone={typeMeta.tone} />
                              <Text style={[styles.microNote, { color: diffColor, fontWeight: '700' }]}>
                                {item.problemRating ?? '—'}
                              </Text>
                              <Text style={[styles.microNote, { color: theme.colors.textMuted }]}>
                                · {item.scheduledDate}
                              </Text>
                            </View>
                          </View>
                          {item.status === 'completed' ? (
                            <CheckCircle2 size={21} color={theme.colors.success} />
                          ) : (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t('common.openOnCf')}
                              onPress={() => void Linking.openURL(item.url).catch(() => setActionError(t('train.problemLinkError')))}
                              style={[styles.openPill, { backgroundColor: theme.colors.accentPrimaryMuted }]}
                            >
                              <ExternalLink size={14} color={theme.colors.accentAzure} />
                            </Pressable>
                          )}
                        </View>
                        <Pressable accessibilityRole="button" accessibilityState={{expanded:expandedPlanItem===item.id}}
                          onPress={()=>setExpandedPlanItem(expandedPlanItem===item.id?null:item.id)}
                          style={{minHeight:44,justifyContent:'center'}}>
                          <Text style={[styles.bodyText,rtlText,{color:theme.colors.brandPrimary}]}>{t('train.whyPick')}</Text>
                        </Pressable>
                        {expandedPlanItem===item.id && <Text style={[styles.bodyText,rtlText,{color:theme.colors.textSecondary}]}>
                          {localizePlanItemReason(item.reason, item, locale, localizeTopicTag)}
                        </Text>}
                      </View>
                    );
                  })}
                </View>
              ) : (
                <EmptyState
                  icon={<Target size={22} color={theme.colors.accentAzure} />}
                  title={t('train.noPlanTitle')}
                  subtitle={t('train.noPlanSub')}
                />
              )}
            </SurfaceCard>

            {/* Additional practice */}
            <SurfaceCard>
              <SectionHeader title={t('train.mlSectionTitle')} />
              {recsQuery.isLoading ? <ActivityIndicator color={theme.colors.brandPrimary} /> : null}

              <View style={styles.listGap}>
                {recommendations.slice(1, showMoreProblems ? 7 : 4).map((rec) => {
                  const diffColor =
                    rec.rating !== null
                      ? theme.mode === 'dark'
                        ? getRankByRating(rec.rating).hexDark
                        : getRankByRating(rec.rating).hexLight
                      : theme.colors.accentGold;
                  return (
                    <View
                      key={rec.problemKey}
                      style={[
                        styles.problemCard,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <View style={[styles.problemTop, rtlRow]}>
                        <View style={{ flex: 1, gap: 3 }}>
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                            {`\u2066${rec.problemKey} · ${rec.name}\u2069`}
                          </Text>
                          <View style={[styles.badgeRow, rtlRow]}>
                            <Text style={{ color: diffColor, fontWeight: '700', fontSize: 12, fontVariant: ['tabular-nums'] }}>
                              {rec.rating ?? '—'}
                            </Text>
                          </View>
                        </View>
                        <View style={[rtlRow, { gap: 6 }]}>
                          <Pressable
                            accessibilityLabel={t('train.savedProblems')}
                            onPress={() =>
                              saveBookmarkMutation.mutate({
                                problemKey: rec.problemKey,
                                problemName: rec.name,
                                problemRating: rec.rating,
                                tags: rec.tags,
                                featureVector: rec.featureVector,
                              })
                            }
                            style={[styles.openPill, { backgroundColor: theme.colors.surfaceSubtle }]}
                          >
                            <Bookmark size={14} color={theme.colors.accentGold} />
                          </Pressable>
                          <Pressable
                            accessibilityLabel={t('common.openOnCf')}
                            onPress={() => void Linking.openURL(rec.url).catch(() => setActionError(t('train.problemLinkError')))}
                            style={[styles.openPill, { backgroundColor: theme.colors.accentPrimaryMuted }]}
                          >
                            <ExternalLink size={14} color={theme.colors.accentAzure} />
                          </Pressable>
                        </View>
                      </View>

                      <Text style={[styles.microNote, { color: theme.colors.textSecondary }, rtlText]}>
                        {locale === 'ar' ? rec.reasonAr : rec.reasonEn}
                      </Text>

                      <RecommendationActions item={rec}/>
                    </View>
                  );
                })}
              </View>
              {recommendations.length > 4 ? <Pressable accessibilityRole="button"
                accessibilityState={{ expanded: showMoreProblems }} onPress={() => setShowMoreProblems(value => !value)}
                style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={[TYPOGRAPHY.bodyStrong, { color: theme.colors.brandPrimary }, rtlText]}>
                  {t(showMoreProblems ? 'spectrum.hidePracticeOptions' : 'spectrum.showPracticeOptions')}
                </Text>
              </Pressable> : null}
            </SurfaceCard>
          </>
        ) : null}

        {/* TAB 2: PROBLEM EXPLORER */}
        {tab === 'explorer' ? (
          <SurfaceCard>
            <SegmentedControl<'recommended' | 'all' | 'saved'>
              value={explorerFilter}
              onChange={setExplorerFilter}
              options={[
                { key: 'recommended', label: t('train.recommended') },
                { key: 'all', label: t('train.allProblems') },
                { key: 'saved', label: t('train.savedProblems') },
              ]}
            />

            {explorerFilter === 'all' ? (
              <View style={styles.listGap}>
                <TextInput
                  value={searchQ}
                  onChangeText={setSearchQ}
                  placeholder={t('train.searchPlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.colors.surfaceSubtle,
                      borderColor: theme.colors.borderStrong,
                      color: theme.colors.textPrimary,
                      textAlign: isRTL ? 'right' : 'left',
                    },
                  ]}
                />
                <View style={[styles.chipWrap, rtlRow]}>
                  {(
                    [
                      [800, 1100],
                      [1200, 1500],
                      [1600, 1900],
                      [2000, 3500],
                    ] as Array<[number, number]>
                  ).map(([lo, hi]) => {
                    const active = ratingBand?.[0] === lo && ratingBand?.[1] === hi;
                    return (
                      <Pressable
                        key={`${lo}-${hi}`}
                        onPress={() => setRatingBand(active ? null : [lo, hi])}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surfaceSubtle,
                            borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                          },
                        ]}
                      >
                        <Text style={{ color: active ? theme.colors.textOnAccent : theme.colors.textSecondary, fontSize: 11.5, fontWeight: '600' }}>
                          {lo}–{hi}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={[styles.chipWrap, rtlRow]}>
                  {FOCUS_TOPICS.map((tag) => {
                    const active = selectedTag === tag;
                    return (
                      <Pressable
                        key={tag}
                        onPress={() => setSelectedTag(active ? '' : tag)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.colors.accentAzure : theme.colors.surfaceSubtle,
                            borderColor: active ? theme.colors.accentAzure : theme.colors.border,
                          },
                        ]}
                      >
                        <Text style={{ color: active ? '#070A10' : theme.colors.textSecondary, fontSize: 11.5, fontWeight: '600' }}>
                          {localizeTopicTag(tag, locale)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={styles.listGap}>
              {explorerFilter === 'recommended'
                ? recommendations.map((p) => (
                    <View
                      key={p.problemKey}
                      style={[
                        styles.problemCard,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <View style={[styles.problemTop, rtlRow]}>
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                            {p.problemKey} · {p.name}
                          </Text>
                          <Text style={[styles.microNote, { color: theme.colors.textMuted }, rtlText]}>
                            {p.rating ?? '—'}
                          </Text>
                        </View>
                        <View style={[rtlRow, { gap: 6 }]}>
                          <Pressable
                            accessibilityLabel={t('train.savedProblems')}
                            onPress={() =>
                              saveBookmarkMutation.mutate({
                                problemKey: p.problemKey,
                                problemName: p.name,
                                problemRating: p.rating,
                                tags: p.tags,
                                featureVector: p.featureVector,
                              })
                            }
                            style={[styles.openPill, { backgroundColor: theme.colors.surfaceSubtle }]}
                          >
                            <Bookmark size={14} color={theme.colors.accentGold} />
                          </Pressable>
                          <Pressable
                            accessibilityLabel={t('common.openOnCf')}
                            onPress={() => void Linking.openURL(p.url).catch(() => setActionError(t('train.problemLinkError')))}
                            style={[styles.openPill, { backgroundColor: theme.colors.accentPrimaryMuted }]}
                          >
                            <ExternalLink size={14} color={theme.colors.accentAzure} />
                          </Pressable>
                        </View>
                      </View>
                      <Text style={[styles.microNote, { color: theme.colors.textSecondary }, rtlText]}>
                        {locale === 'ar' ? p.reasonAr : p.reasonEn}
                      </Text>
                      <RecommendationActions item={p}/>
                    </View>
                  ))
                : explorerFilter === 'all'
                  ? (catalogQuery.data?.items ?? []).map((p) => (
                      <Pressable
                        key={p.problemKey}
                        onPress={() => void Linking.openURL(p.url).catch(() => setActionError(t('train.problemLinkError')))}
                        style={[
                          styles.problemCard,
                          { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                        ]}
                      >
                        <View style={[styles.problemTop, rtlRow]}>
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                            {p.problemKey} · {p.name}
                          </Text>
                          <Text style={{ color: theme.colors.accentAzure, fontWeight: '700', fontSize: 12 }}>
                            {p.rating ?? '—'}
                          </Text>
                        </View>
                        <Text style={[styles.microNote, { color: theme.colors.textMuted }, rtlText]}>
                          {p.tags
                            .slice(0, 4)
                            .map((tg) => localizeTopicTag(tg, locale))
                            .join(' · ') || t('common.untagged')}{' '}
                          · {t('train.solvesMeta', { n: formatNumber(p.solvedCount) })}
                        </Text>
                      </Pressable>
                    ))
                  : (savedQuery.data?.items ?? []).length > 0
                    ? (savedQuery.data?.items ?? []).map((p) => (
                        <Pressable
                          key={p.problemKey}
                          onPress={() => void Linking.openURL(p.url).catch(() => setActionError(t('train.problemLinkError')))}
                          style={[
                            styles.problemCard,
                            { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                          ]}
                        >
                          <View style={[styles.problemTop, rtlRow]}>
                            <Text style={[styles.rowTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                              {p.problemKey} · {p.problemName}
                            </Text>
                            <Text style={{ color: theme.colors.accentGold, fontWeight: '700', fontSize: 12 }}>
                              {p.problemRating ?? '—'}
                            </Text>
                          </View>
                        </Pressable>
                      ))
                    : (
                        <EmptyState
                          icon={<Bookmark size={20} color={theme.colors.accentGold} />}
                          title={t('train.noBookmarksTitle')}
                          subtitle={t('train.noBookmarksSub')}
                        />
                      )}
            </View>
          </SurfaceCard>
        ) : null}

        {/* TAB 3: TIMED PRACTICE SESSIONS */}
        {tab === 'sessions' ? (
          <SurfaceCard>
            <SectionHeader title={t('train.startSession')} subtitle={t('train.sessionDesc')} />
            <View style={[styles.btnRow, rtlRow]}>
              {[
                { label: t('train.preset30'), sec: 1800, count: 2 },
                { label: t('train.preset60'), sec: 3600, count: 3 },
                { label: t('train.preset90'), sec: 5400, count: 4 },
              ].map((preset) => (
                <ActionButton
                  key={preset.sec}
                  label={preset.label}
                  disabled={startSessionMutation.isPending}
                  onPress={() => {
                    const keys = recommendations
                      .slice(0, preset.count)
                      .map((r) => r.problemKey);
                    startSessionMutation.mutate({
                      title: preset.label,
                      durationSec: preset.sec,
                      problemKeys: keys,
                    });
                  }}
                  variant="primary"
                  icon={<Play size={14} color={theme.colors.textOnAccent} />}
                  wrapLabel
                  style={{ flexGrow: 1, flexBasis: '46%', minWidth: 0 }}
                />
              ))}
            </View>

            <SectionHeader title={t('train.sessionHistory')} />
            {(sessionsQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                icon={<Clock size={20} color={theme.colors.accentAzure} />}
                title={t('train.noSessionsTitle')}
                subtitle={t('train.noSessionsSub')}
              />
            ) : (
              <View style={styles.listGap}>
                {(sessionsQuery.data?.items ?? []).map((s) => (
                  <Pressable
                    key={s.id}
                    testID="practice-session-history-item"
                    accessibilityRole="button"
                    onPress={() => router.push(`/practice/${s.id}` as never)}
                    style={[
                      styles.problemCard,
                      { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                    ]}
                  >
                    <View style={[styles.problemTop, rtlRow]}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>{localizeSessionTitle(s.title,locale)}</Text>
                      <PillBadge
                        label={localizeSessionStatus(s.status, locale)}
                        tone={s.status === 'active' ? 'success' : s.status === 'paused' ? 'warning' : 'neutral'}
                      />
                    </View>
                    <Text style={[styles.microNote, { color: theme.colors.textSecondary }, rtlText]}>
                      {t('train.sessionRowMeta', {
                        rec: Math.round(s.recordedDurationSec / 60),
                        target: Math.round(s.targetDurationSec / 60),
                        solved: s.solvedKeys.length,
                        total: s.problemQueue.length,
                      })}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </SurfaceCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  title: { ...TYPOGRAPHY.h1 },
  coachHeadRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm, flexWrap: 'wrap' },
  coachTitle: { ...TYPOGRAPHY.h2 },
  bodyText: { ...TYPOGRAPHY.body },
  actionList: { gap: 8 },
  plainBlock: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 4,
  },
  plainLabel: {
    ...TYPOGRAPHY.micro,
    fontWeight: '700',
  },
  advToggleRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  actionStepRow: {
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.sm + 2,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  stepNumBadge: {
    width: 24,
    height: 24,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { fontSize: 11.5, fontWeight: '700' },
  actionBullet: { ...TYPOGRAPHY.caption, flex: 1 },
  microNote: { ...TYPOGRAPHY.micro },
  goalForm: { gap: SPACING.md, padding: SPACING.md, borderRadius: RADII.md, borderWidth: 1 },
  inputGrid: { gap: SPACING.sm },
  inputCol: { flex: 1, gap: 4 },
  inputLabel: { ...TYPOGRAPHY.micro, fontWeight: '600' },
  input: {
    minHeight: 44,
    borderRadius: RADII.sm,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    ...TYPOGRAPHY.body,
  },
  chipWrap: { flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: RADII.pill, borderWidth: 1 },
  btnRow: { gap: SPACING.sm, flexWrap: 'wrap' },
  progressTrack: { height: 7, borderRadius: RADII.pill, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: RADII.pill },
  listGap: { gap: SPACING.sm },
  problemCard: { borderRadius: RADII.md, borderWidth: 1, padding: SPACING.md, gap: 8 },
  problemTop: { alignItems: 'center', justifyContent: 'space-between', gap: SPACING.sm },
  badgeRow: { alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  rowTitle: { ...TYPOGRAPHY.bodyStrong },
  openPill: { width: 44, height: 44, borderRadius: RADII.sm, alignItems: 'center', justifyContent: 'center' },
  coachFocus: { borderTopWidth: 1, paddingTop: SPACING.sm, gap: 4 },
  coachDetails: { minHeight: 44, alignItems: 'center', justifyContent: 'space-between', gap: SPACING.sm },
  mlBanner: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 6,
  },
  mlBannerTop: { alignItems: 'center', gap: 8 },
  fbRow: { gap: 7, flexWrap: 'wrap', marginTop: 2 },
  fbChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
});
