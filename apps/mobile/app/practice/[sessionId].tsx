import {sessionNow} from '../../src/lib/session-clock';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, Pause, Play, RefreshCw, Square } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { computeTimerSnapshot, type SessionTimerState } from '@anodos/training';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { localizeSessionTitle, localizeSessionStatus } from '../../src/i18n/translations';
import { ArchitecturalPattern } from '../../src/components/ArchitecturalPattern';
import {
  ActionButton,
  PillBadge,
  ScreenHeader,
  SectionHeader,
  SurfaceCard,
  ToastBanner,
} from '../../src/components/UiPrimitives';

interface SessionDetail {
  id: string;
  title: string;
  status: SessionTimerState['status'];
  startedAtMs: number;
  targetDurationSec: number;
  pausedAtMs: number | null;
  totalPausedMs: number;
  endedAtMs: number | null;
  problemQueue: Array<{ problemKey: string; solved: boolean; url: string }>;
  solvedKeys: string[];
  notes: string;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}



function SessionClock({session,onExpire}:{session:SessionDetail;onExpire:()=>void}) {
  const {t,isRTL,locale}=useI18n();
  const {theme}=useTheme();
  const [now,setNow]=useState(sessionNow);
  const expire=React.useRef(onExpire);
  expire.current=onExpire;
  useEffect(()=>{
    if(session.status!=='active') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done=false;
    const tick=()=>{
      clearTimeout(timer);
      if(done) return;
      const at=sessionNow();
      setNow(at);
      if(computeTimerSnapshot(session,at).isExpired) {
        done=true;
        expire.current();
        return;
      }
      timer=setTimeout(tick,1000-Math.max(0,at-session.startedAtMs-session.totalPausedMs)%1000);
    };
    tick();
    const sub=AppState.addEventListener('change',state=>{if(state==='active') tick();else clearTimeout(timer)});
    return ()=>{clearTimeout(timer);sub.remove()};
  },[session.id,session.status,session.totalPausedMs,session.startedAtMs,session.targetDurationSec]);
  const snap=computeTimerSnapshot(session,now);
  const finished=session.status==='completed'||session.status==='abandoned';
  return (<View style={styles.clockBox}>
                <Text
                  style={[
                    styles.clockLabel,
                    { color: theme.colors.textMuted, letterSpacing: isRTL ? 0 : 1.2 },
                  ]}
                >
                  {finished ? localizeSessionStatus(session.status,locale) : snap.isExpired ? t('train.sessionExpired') : t('train.remainingTime')}
                </Text>
                <Text
                  testID="session-clock"
                  style={[
                    styles.clockDigits,
                    {
                      color:
                        session.status === 'paused'
                          ? theme.colors.warning
                          : snap.isExpired
                            ? theme.colors.accentGold
                            : theme.colors.accentAzure,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {formatClock(finished ? snap.recordedDurationSec : snap.remainingSec)}
                </Text>
                <View style={[styles.progressTrack, { backgroundColor: theme.colors.surfaceSubtle }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min(100, Math.max(2, snap.progressPct))}%`,
                        backgroundColor: snap.isExpired ? theme.colors.accentGold : theme.colors.accentAzure,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.clockSub, { color: theme.colors.textSecondary }]}>
                  {t('train.recordedProgress', {
                    rec: formatClock(snap.recordedDurationSec),
                    target: formatClock(session.targetDurationSec),
                    pct: snap.progressPct,
                  })}
                </Text>
              </View>);
}

const ProblemQueue=React.memo(function ProblemQueue({items}:{items:SessionDetail['problemQueue']}) {
  const {theme}=useTheme();
  const {rtlRow,t}=useI18n();
  return (<View style={{ gap: SPACING.sm }}>
                {items.map((item) => (
                  <Pressable
                    key={item.problemKey}
                    onPress={() => void Linking.openURL(item.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                    style={[
                      styles.queueRow,
                      rtlRow,
                      { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                    ]}
                  >
                    <View style={[rtlRow, { alignItems: 'center', gap: 10 }]}>
                      {item.solved ? (
                        <CheckCircle2 size={18} color={theme.colors.success} />
                      ) : (
                        <RefreshCw size={16} color={theme.colors.textMuted} />
                      )}
                      <Text style={[styles.queueText, { color: theme.colors.textPrimary }]}>
                        {item.problemKey}
                      </Text>
                    </View>
                    <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                      <Text style={{ color: theme.colors.accentAzure, fontSize: 12, fontWeight: '600' }}>
                        {t('common.openOnCf')}
                      </Text>
                      <ExternalLink size={14} color={theme.colors.accentAzure} />
                    </View>
                  </Pressable>
                ))}
              </View>);
});

export default function PracticeSessionScreen() {
  const { theme } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText } = useI18n();
  const { repo, syncHandleNow, bumpDataRevision } = useLocalCore();
  const router = useRouter();
  const qc = useQueryClient();
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();

  const draft = React.useRef<string | undefined>(undefined);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesInitialized, setNotesInitialized] = useState(false);
  const [toast, setToast] = useState(false);

  const query = useQuery<{ session: SessionDetail }>({
    queryKey: ['practice-session-local', sessionId],
    staleTime: 0,
    gcTime: 0,
    enabled: Boolean(sessionId && repo),
    queryFn: async () => {
      const localSession = await repo!.getPracticeSession(sessionId!);
      if (!localSession) throw new Error(t('common.noData'));
      return { session: localSession };
    },
  });

  const session = query.data?.session;

  useEffect(() => {
    if (session && !notesInitialized) {
      draft.current = session.notes;
      setNotesDraft(session.notes);
      setNotesInitialized(true);
    }
  }, [session, notesInitialized]);

  const actionMutation = useMutation({
    mutationFn: async (payload: {action: 'pause'|'resume'|'end'|'notes'|'sync'; at: number; notes?: string; silent?: boolean}) => {
      if (!repo || !sessionId) throw new Error(t('common.errorGeneric'));
      if (payload.action === 'sync') await syncHandleNow(undefined, true);
      const updated = await repo.updatePracticeSession(sessionId, payload.action, {
        notes: payload.notes, nowMs: payload.action === 'sync' ? sessionNow() : payload.at,
      });
      if (!updated) throw new Error(t('common.noData'));
      return updated;
    },
    onSuccess: (updated, payload) => {
      qc.setQueryData(['practice-session-local', sessionId], {session: updated});
      if (updated.status === 'completed' && session?.status !== 'completed') bumpDataRevision();
      if (payload.action !== 'notes' || updated.status === 'completed')
        void qc.invalidateQueries({queryKey: ['training-sessions-local']});
      if (payload.action === 'notes' && !payload.silent) setToast(true);
    },
  });
  const send = (action: 'pause'|'resume'|'end'|'notes'|'sync', silent=false) =>
    actionMutation.mutate({ action, at: sessionNow(), notes: action==='sync' ? undefined : draft.current, silent });
  const finish = () => send('end');
  const saveDraft = React.useRef(()=>{});
  saveDraft.current = () => {
    if (draft.current !== undefined && draft.current !== session?.notes) send('notes', true);
  };
  useEffect(() => {
    const sub=AppState.addEventListener('change', state => {if(state!=='active') saveDraft.current()});
    return () => {sub.remove();saveDraft.current()};
  }, []);
  useEffect(() => {
    if (!notesInitialized || notesDraft === session?.notes) return;
    const timeout=setTimeout(()=>saveDraft.current(),650);
    return ()=>clearTimeout(timeout);
  }, [notesDraft, notesInitialized, session?.notes]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top','bottom']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <ScreenHeader
          title={session?.title ? localizeSessionTitle(session.title,locale) : t('train.activeSession')}
          onBack={() => router.back()}
          rightSlot={
            session ? (
              <PillBadge
                label={localizeSessionStatus(session.status, locale)}
                tone={session.status === 'active' ? 'success' : session.status === 'paused' ? 'warning' : 'neutral'}
              />
            ) : null
          }
        />

        {toast ? <ToastBanner message={t('train.notesSaved')} tone="success" onDismiss={() => setToast(false)} /> : null}

        {query.isError || actionMutation.isError ? (
          <ToastBanner tone="danger" message={t(query.isError ? 'common.noData' : 'common.errorGeneric')} />
        ) : null}
        {query.isLoading && !session ? (
          <ActivityIndicator size="large" color={theme.colors.accentAzure} />
        ) : null}

        {session ? (
          <>
            {/* Authoritative Wall-Clock Focus Timer Card */}
            <SurfaceCard variant="hero">
              <ArchitecturalPattern variant="hero" />
              <SessionClock session={session} onExpire={finish} />

              {session.status === 'active' || session.status === 'paused' ? (
                <View style={[styles.btnRow, rtlRow]}>
                  {session.status === 'active' ? (
                    <ActionButton
                      label={t('train.pause')}
                      onPress={() => send('pause')}
                      variant="gold"
                      icon={<Pause size={16} color={theme.colors.accentGold} />}
                      style={{ flex: 1 }}
                    />
                  ) : (
                    <ActionButton
                      label={t('train.resume')}
                      onPress={() => send('resume')}
                      variant="secondary"
                      icon={<Play size={16} color={theme.colors.accentAzure} />}
                      style={{ flex: 1 }}
                    />
                  )}

                  <ActionButton
                    label={t('train.endSession')}
                    onPress={() => send('end')}
                    variant="danger"
                    icon={<Square size={15} color={theme.colors.danger} />}
                    style={{ flex: 1 }}
                  />
                </View>
              ) : (
                <View style={[styles.summaryPill, { backgroundColor: theme.colors.successMuted }]}>
                  <Text style={{ color: theme.colors.success, fontWeight: '700', fontSize: 13, textAlign: 'center' }}>
                    {t('train.sessionSummary', {
                      rec: formatClock(computeTimerSnapshot(session).recordedDurationSec),
                      solved: session.solvedKeys.length,
                      total: session.problemQueue.length,
                    })}
                  </Text>
                </View>
              )}
            </SurfaceCard>

            {/* Problem Queue */}
            <SurfaceCard>
              <SectionHeader
                title={t('train.problemQueue')}
                actionLabel={actionMutation.isPending && actionMutation.variables.action==='sync' ? t('common.syncing') : t('train.reverifyPlan')}
                onAction={() => send('sync')}
                showChevron={false}
              />
              <ProblemQueue items={session.problemQueue} />
            </SurfaceCard>

            {/* Personal Session Notes */}
            <SurfaceCard>
              <SectionHeader
                title={t('train.notes')}
                actionLabel={t('common.save')}
                onAction={() => send('notes')}
                showChevron={false}
              />
              <TextInput
                multiline
                numberOfLines={5}
                value={notesDraft}
                onChangeText={value=>{draft.current=value;setNotesDraft(value)}}
                placeholder={t('train.notesPlaceholder')}
                placeholderTextColor={theme.colors.textMuted}
                style={[
                  styles.notesInput,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderColor: theme.colors.borderStrong,
                    color: theme.colors.textPrimary,
                    textAlign: isRTL ? 'right' : 'left',
                  },
                ]}
              />
            </SurfaceCard>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  clockBox: { alignItems: 'center', gap: 10, paddingVertical: SPACING.sm },
  clockLabel: { ...TYPOGRAPHY.micro, fontWeight: '700' },
  clockDigits: { fontVariant: ['tabular-nums'], direction: 'ltr', fontSize: 50, fontWeight: '700', letterSpacing: -1 },
  progressTrack: { width: '100%', height: 6, borderRadius: RADII.pill, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: RADII.pill },
  clockSub: { ...TYPOGRAPHY.caption, fontVariant: ['tabular-nums'] },
  btnRow: { gap: SPACING.sm },
  summaryPill: { padding: SPACING.md, borderRadius: RADII.md, alignItems: 'center' },
  queueRow: {
    minHeight: 50,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  queueText: { ...TYPOGRAPHY.bodyStrong },
  notesInput: {
    minHeight: 120,
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    textAlignVertical: 'top',
    ...TYPOGRAPHY.body,
  },
});
