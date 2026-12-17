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
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trophy,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { apiFetch } from '../../src/lib/api-client';
import { localizeChallengeStatus } from '../../src/i18n/translations';
import { ActionButton, ScreenHeader, SectionHeader, SurfaceCard } from '../../src/components/UiPrimitives';

interface ChallengeDetail {
  id: string;
  status: string;
  difficultyMin: number;
  difficultyMax: number;
  durationMinutes: number;
  startedAt: number | null;
  endsAt: number | null;
  winnerUserId: string | null;
  isDraw: boolean;
  fairnessNote: string;
  participants: Array<{
    userId: string;
    handle: string;
    invitationStatus: string;
    score: number;
    solvedCount: number;
    penaltySeconds: number;
  }>;
  problems: Array<{
    problemKey: string;
    problemOrder: number;
    problemName: string;
    problemRating: number | null;
    basePoints: number;
    url: string;
  }>;
  results: Array<{
    userId: string;
    problemKey: string;
    cfSubmissionId: number;
    pointsAwarded: number;
  }>;
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function ChallengeRoomScreen() {
  const { theme } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText } = useI18n();
  const { user, mode, socialBackendEnabled } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [nowSec, setNowSec] = useState(Math.floor(Date.now() / 1000));

  useEffect(() => {
    const interval = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNowSec(Math.floor(Date.now() / 1000));
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, []);

  const query = useQuery<{ challenge: ChallengeDetail }>({
    queryKey: ['arena-challenge', id],
    enabled: Boolean(id) && socialBackendEnabled && mode === 'authenticated',
    queryFn: () => apiFetch(`/api/v1/arena/challenges/${id}`),
  });

  const verifyMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ challenge: ChallengeDetail }>(`/api/v1/arena/challenges/${id}/verify`, { method: 'POST' }),
    onSuccess: (res) => {
      qc.setQueryData(['arena-challenge', id], res);
      qc.invalidateQueries({ queryKey: ['arena-challenges'] });
    },
  });

  const respondMutation = useMutation({
    mutationFn: (decision: 'accept' | 'decline') =>
      apiFetch<{ challenge: ChallengeDetail }>(`/api/v1/arena/challenges/${id}/respond`, {
        method: 'POST',
        body: { decision },
      }),
    onSuccess: (res) => {
      qc.setQueryData(['arena-challenge', id], res);
      qc.invalidateQueries({ queryKey: ['arena-challenges'] });
    },
  });

  const rematchMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ challenge: ChallengeDetail }>(`/api/v1/arena/challenges/${id}/rematch`, { method: 'POST' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['arena-challenges'] });
      router.replace(`/challenge/${res.challenge.id}` as never);
    },
  });

  const ch = query.data?.challenge;
  const remainingSec = ch?.endsAt ? Math.max(0, ch.endsAt - nowSec) : 0;
  const myPart = ch?.participants.find((p) => p.userId === user?.id);
  const winnerHandle = ch?.participants.find((p) => p.userId === ch.winnerUserId)?.handle;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader
          title={t('arena.matchRoomTitle')}
          subtitle={
            ch ? `${localizeChallengeStatus(ch.status, locale)} · ${ch.difficultyMin}–${ch.difficultyMax}` : undefined
          }
          onBack={() => router.back()}
        />

        {query.isLoading && !ch ? <ActivityIndicator size="large" color={theme.colors.accentAzure} /> : null}

        {ch ? (
          <>
            <SurfaceCard variant="hero">
              {ch.status === 'active' ? (
                <View style={styles.centerBox}>
                  <Text
                    style={{
                      color: theme.colors.textMuted,
                      fontSize: 11,
                      fontWeight: '700',
                      letterSpacing: isRTL ? 0 : 1,
                    }}
                  >
                    {t('arena.remainingWindow')}
                  </Text>
                  <Text
                    style={{
                      color: remainingSec === 0 ? theme.colors.accentGold : theme.colors.accentAzure,
                      fontSize: 44,
                      fontWeight: '700',
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {formatCountdown(remainingSec)}
                  </Text>
                </View>
              ) : ch.status === 'completed' ? (
                <View style={styles.centerBox}>
                  <Trophy size={28} color={theme.colors.accentGold} />
                  <Text style={[styles.title, { color: theme.colors.textPrimary, textAlign: 'center' }]}>
                    {ch.isDraw
                      ? t('arena.matchDraw')
                      : t('arena.matchWinner', { handle: winnerHandle ?? t('profile.verifiedBadge') })}
                  </Text>
                </View>
              ) : ch.status === 'pending' && myPart?.invitationStatus === 'pending' ? (
                <View style={{ gap: SPACING.sm }}>
                  <Text style={{ color: theme.colors.textPrimary, fontWeight: '700', textAlign: 'center' }}>
                    {t('arena.matchInvited')}
                  </Text>
                  <View style={[styles.btnRow, rtlRow]}>
                    <ActionButton
                      label={t('arena.acceptStart')}
                      onPress={() => respondMutation.mutate('accept')}
                      variant="primary"
                      style={{ flex: 1 }}
                    />
                    <ActionButton
                      label={t('arena.decline')}
                      onPress={() => respondMutation.mutate('decline')}
                      variant="danger"
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              ) : (
                <Text style={{ color: theme.colors.textSecondary, textAlign: 'center' }}>
                  {t('arena.waitingOpponent')}
                </Text>
              )}

              <View style={[styles.scoreRow, rtlRow]}>
                {ch.participants.map((p) => (
                  <View
                    key={p.userId}
                    style={[
                      styles.playerCard,
                      {
                        backgroundColor: theme.colors.surfaceElevated,
                        borderColor: ch.winnerUserId === p.userId ? theme.colors.accentGold : theme.colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.playerHandle, { color: theme.colors.textPrimary }]} numberOfLines={1}>
                      {p.handle}
                    </Text>
                    <Text style={[styles.playerScore, { color: theme.colors.accentAzure }]}>{p.score}</Text>
                    <Text style={{ color: theme.colors.textMuted, fontSize: 11 }}>
                      {t('arena.scorePts', { pts: p.score, solved: p.solvedCount })}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={[styles.btnRow, rtlRow]}>
                {ch.status === 'active' ? (
                  <ActionButton
                    label={t('arena.verifyMatch')}
                    onPress={() => verifyMutation.mutate()}
                    loading={verifyMutation.isPending}
                    variant="primary"
                    icon={<RefreshCw size={15} color={theme.colors.textOnAccent} />}
                    style={{ flex: 1 }}
                  />
                ) : null}
                {ch.status === 'completed' ? (
                  <ActionButton
                    label={t('arena.rematch')}
                    onPress={() => rematchMutation.mutate()}
                    loading={rematchMutation.isPending}
                    variant="gold"
                    icon={<RotateCcw size={15} color={theme.colors.accentGold} />}
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader title={t('arena.matchProblems')} />
              <View style={{ gap: SPACING.sm }}>
                {ch.problems.map((pr) => {
                  const mySolved = ch.results.some((r) => r.userId === user?.id && r.problemKey === pr.problemKey);
                  return (
                    <Pressable
                      key={pr.problemKey}
                      onPress={() => void Linking.openURL(pr.url).catch(()=>Alert.alert(t('train.problemLinkError')))}
                      style={[
                        styles.probRow,
                        rtlRow,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[styles.playerHandle, { color: theme.colors.textPrimary }, rtlText]}>
                          {pr.problemKey} · {pr.problemName}
                        </Text>
                        <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                          {pr.problemRating ?? '—'} · {pr.basePoints} pts
                        </Text>
                      </View>
                      {mySolved ? (
                        <CheckCircle2 size={18} color={theme.colors.success} />
                      ) : (
                        <ExternalLink size={16} color={theme.colors.accentAzure} />
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </SurfaceCard>

            <View style={[styles.fairRow, rtlRow, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
              <ShieldAlert size={15} color={theme.colors.textMuted} />
              <Text style={[{ color: theme.colors.textMuted, fontSize: 11, flex: 1 }, rtlText]}>
                {t('arena.fairnessNotice')}
              </Text>
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  title: { ...TYPOGRAPHY.h2 },
  centerBox: { alignItems: 'center', gap: 6, paddingVertical: SPACING.sm },
  btnRow: { gap: SPACING.sm },
  scoreRow: { gap: SPACING.sm },
  playerCard: {
    flex: 1,
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
    gap: 4,
  },
  playerHandle: { ...TYPOGRAPHY.bodyStrong },
  playerScore: { ...TYPOGRAPHY.metricLg, fontVariant: ['tabular-nums'] },
  probRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  fairRow: {
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
});
