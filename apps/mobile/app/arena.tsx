import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Cloud,
  Plus,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../src/providers/ThemeProvider';
import { useI18n } from '../src/providers/I18nProvider';
import { useAuth } from '../src/providers/AuthProvider';
import { apiFetch } from '../src/lib/api-client';
import { localizeChallengeStatus } from '../src/i18n/translations';
import { ArchitecturalPattern } from '../src/components/ArchitecturalPattern';
import {
  ActionButton,
  EmptyState,
  PillBadge,
  ScreenHeader,
  SectionHeader,
  SegmentedControl,
  SurfaceCard,
  ToastBanner,
} from '../src/components/UiPrimitives';

type ArenaSegment = 'challenges' | 'friends' | 'squads' | 'leaderboards';

export default function ArenaScreen() {
  const { theme } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const { mode, socialBackendEnabled, signInWithCodeforces } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [segment, setSegment] = useState<ArenaSegment>('challenges');
  const [lbScope, setLbScope] = useState<'weekly' | 'monthly' | 'friends' | 'squads'>('weekly');
  const [friendHandleInput, setFriendHandleInput] = useState('');
  const [squadName, setSquadName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [opponentHandle, setOpponentHandle] = useState('');
  const [diffMin, setDiffMin] = useState('1200');
  const [diffMax, setDiffMax] = useState('1600');
  const [problemCount, setProblemCount] = useState('3');
  const [durationMin, setDurationMin] = useState('60');
  const [notice, setNotice] = useState<string | null>(null);

  const challengesQuery = useQuery<{
    items: Array<{
      id: string;
      status: string;
      difficultyMin: number;
      difficultyMax: number;
      problemCount: number;
      durationMinutes: number;
      myInvitationStatus: string;
      participants: Array<{ userId: string; handle: string; score: number; solvedCount: number; invitationStatus: string }>;
      isDraw: boolean;
      winnerUserId: string | null;
    }>;
  }>({
    queryKey: ['arena-challenges'],
    enabled: socialBackendEnabled && mode === 'authenticated',
    queryFn: () => apiFetch('/api/v1/arena/challenges'),
  });

  const friendsQuery = useQuery<{
    friends: Array<{ id: string; handle: string; displayName: string; rating: number | null; rank: string | null }>;
    incomingRequests: Array<{ id: string; handle: string; displayName: string; rating: number | null }>;
    outgoingRequests: Array<{ id: string; handle: string; displayName: string }>;
  }>({
    queryKey: ['social-friends'],
    enabled: socialBackendEnabled && mode === 'authenticated',
    queryFn: () => apiFetch('/api/v1/social/friends'),
  });

  const squadsQuery = useQuery<{
    mySquads: Array<{ id: string; name: string; memberCount: number; weeklyGoalSolves: number; inviteCode?: string }>;
    publicSquads: Array<{ id: string; name: string; memberCount: number; weeklyGoalSolves: number }>;
  }>({
    queryKey: ['social-squads'],
    enabled: socialBackendEnabled && mode === 'authenticated',
    queryFn: () => apiFetch('/api/v1/social/squads'),
  });

  const leaderboardQuery = useQuery<{
    scope: string;
    metricFormula: string;
    entries: Array<{
      position: number;
      handle?: string;
      name?: string;
      rating?: number | null;
      ascentIndex?: number;
      avgAscentIndex?: number;
      solvedInWindow?: number;
      totalSolves7d?: number;
      activeDaysInWindow?: number;
      divisionName?: string;
    }>;
  }>({
    queryKey: ['social-leaderboard', lbScope],
    enabled: socialBackendEnabled && (lbScope !== 'friends' || mode === 'authenticated'),
    queryFn: () => apiFetch(`/api/v1/social/leaderboards?scope=${lbScope}`),
  });

  const sendFriendReq = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/social/friends/requests', {
        method: 'POST',
        body: { targetHandle: friendHandleInput.trim() },
      }),
    onSuccess: () => {
      setFriendHandleInput('');
      setNotice(t('arena.friendReqSent'));
      qc.invalidateQueries({ queryKey: ['social-friends'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : t('common.errorGeneric')),
  });

  const respondFriendReq = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'reject' }) =>
      apiFetch(`/api/v1/social/friends/requests/${id}/respond`, { method: 'POST', body: { decision } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['social-friends'] });
    },
  });

  const createSquad = useMutation({
    mutationFn: () =>
      apiFetch<{ squad: { id: string; inviteCode: string } }>('/api/v1/social/squads', {
        method: 'POST',
        body: { name: squadName.trim(), visibility: 'public', weeklyGoalSolves: 25 },
      }),
    onSuccess: (res) => {
      setSquadName('');
      setNotice(t('arena.squadCreated', { code: res.squad.inviteCode }));
      qc.invalidateQueries({ queryKey: ['social-squads'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : t('common.errorGeneric')),
  });

  const joinSquad = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/social/squads/join', { method: 'POST', body: { inviteCode: inviteCode.trim() } }),
    onSuccess: () => {
      setInviteCode('');
      setNotice(t('arena.squadJoined'));
      qc.invalidateQueries({ queryKey: ['social-squads'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : t('common.errorGeneric')),
  });

  const createChallenge = useMutation({
    mutationFn: () =>
      apiFetch<{ challenge: { id: string } }>('/api/v1/arena/challenges', {
        method: 'POST',
        body: {
          opponentHandle: opponentHandle.trim(),
          difficultyMin: Number(diffMin) || 1200,
          difficultyMax: Number(diffMax) || 1600,
          problemCount: Number(problemCount) || 3,
          durationMinutes: Number(durationMin) || 60,
        },
      }),
    onSuccess: (res) => {
      setOpponentHandle('');
      setNotice(t('arena.challengeSent'));
      qc.invalidateQueries({ queryKey: ['arena-challenges'] });
      router.push(`/challenge/${res.challenge.id}` as never);
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : t('common.errorGeneric')),
  });

  const respondChallenge = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'decline' }) =>
      apiFetch(`/api/v1/arena/challenges/${id}/respond`, { method: 'POST', body: { decision } }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['arena-challenges'] });
      if (vars.decision === 'accept') {
        router.push(`/challenge/${vars.id}` as never);
      }
    },
  });

  const pillars = [
    { icon: Swords, title: t('arena.pillar1Title'), desc: t('arena.pillar1Desc'), color: theme.colors.accentGold },
    { icon: Users, title: t('arena.pillar2Title'), desc: t('arena.pillar2Desc'), color: theme.colors.accentAzure },
    { icon: Trophy, title: t('arena.pillar3Title'), desc: t('arena.pillar3Desc'), color: theme.colors.accentCyan },
    { icon: Cloud, title: t('arena.pillar4Title'), desc: t('arena.pillar4Desc'), color: theme.colors.success },
  ];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <ScreenHeader title={t('arena.title')} onBack={() => router.back()} />

        {socialBackendEnabled ? (
          <SegmentedControl<ArenaSegment>
            value={segment}
            onChange={setSegment}
            options={[
              { key: 'challenges', label: t('arena.challenges') },
              { key: 'friends', label: t('arena.friends') },
              { key: 'squads', label: t('arena.squads') },
              { key: 'leaderboards', label: t('arena.leaderboards') },
            ]}
          />
        ) : null}

        {notice ? <ToastBanner message={notice} tone="info" onDismiss={() => setNotice(null)} /> : null}

        {/* FLAGSHIP OPTIONAL STATE WHEN PURE LOCAL-FIRST MODE IS ACTIVE */}
        {!socialBackendEnabled ? (
          <>
            <SurfaceCard variant="hero">
              <ArchitecturalPattern variant="hero" />
              <PillBadge
                label={t('arena.localHeroBadge')}
                tone="cyan"
                icon={<Sparkles size={11} color={theme.colors.accentCyan} />}
              />
              <Text style={[styles.heroTitle, { color: theme.colors.textPrimary }, rtlText]}>
                {t('arena.localHeroTitle')}
              </Text>
              <Text style={[styles.heroDesc, { color: theme.colors.textSecondary }, rtlText]}>
                {t('arena.localHeroDesc')}
              </Text>

              <View style={styles.pillarGrid}>
                {pillars.map((p) => {
                  const Icon = p.icon;
                  return (
                    <View
                      key={p.title}
                      style={[
                        styles.pillarCard,
                        rtlRow,
                        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                      ]}
                    >
                      <View style={[styles.pillarIcon, { backgroundColor: `${p.color}1A` }]}>
                        <Icon size={18} color={p.color} />
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                          {p.title}
                        </Text>
                        <Text style={[styles.pillarDesc, { color: theme.colors.textSecondary }, rtlText]}>
                          {p.desc}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>

              <View style={[styles.btnRow, rtlRow]}>
                <ActionButton
                  label={t('arena.backToCoachBtn')}
                  onPress={() => router.push('/(tabs)/train')}
                  variant="primary"
                  icon={<Sparkles size={15} color={theme.colors.textOnAccent} />}
                  wrapLabel
                  style={{ flex: 1 }}
                />
                <ActionButton
                  label={t('arena.enableCloudBtn')}
                  onPress={() => router.push('/settings' as never)}
                  variant="secondary"
                  icon={<Cloud size={15} color={theme.colors.accentAzure} />}
                  wrapLabel
                  style={{ flex: 1 }}
                />
              </View>
            </SurfaceCard>
          </>
        ) : null}

        {/* 1v1 ARENA CHALLENGES */}
        {socialBackendEnabled && segment === 'challenges' ? (
          mode !== 'authenticated' ? (
            <EmptyState
              icon={<ShieldCheck size={22} color={theme.colors.accentAzure} />}
              title={t('arena.signInRequiredTitle')}
              subtitle={t('arena.signInArenaSub')}
              actionLabel={t('arena.signInNowBtn')}
              onAction={() => void signInWithCodeforces()}
            />
          ) : (
            <>
              <SurfaceCard>
                <SectionHeader title={t('arena.createChallenge')} />
                <TextInput
                  value={opponentHandle}
                  onChangeText={setOpponentHandle}
                  placeholder={t('arena.opponentPlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                  autoCapitalize="none"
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
                <View style={[styles.rowGap, rtlRow]}>
                  <TextInput
                    value={diffMin}
                    onChangeText={setDiffMin}
                    keyboardType="number-pad"
                    placeholder={t('arena.minLabel')}
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.smallInput, { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border, color: theme.colors.textPrimary }]}
                  />
                  <TextInput
                    value={diffMax}
                    onChangeText={setDiffMax}
                    keyboardType="number-pad"
                    placeholder={t('arena.maxLabel')}
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.smallInput, { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border, color: theme.colors.textPrimary }]}
                  />
                  <TextInput
                    value={problemCount}
                    onChangeText={setProblemCount}
                    keyboardType="number-pad"
                    placeholder={t('arena.probsLabel')}
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.smallInput, { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border, color: theme.colors.textPrimary }]}
                  />
                  <TextInput
                    value={durationMin}
                    onChangeText={setDurationMin}
                    keyboardType="number-pad"
                    placeholder={t('arena.minsLabel')}
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.smallInput, { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border, color: theme.colors.textPrimary }]}
                  />
                </View>
                <ActionButton
                  label={t('arena.sendInviteBtn')}
                  disabled={createChallenge.isPending || opponentHandle.trim().length < 2}
                  loading={createChallenge.isPending}
                  onPress={() => createChallenge.mutate()}
                  variant="primary"
                  icon={<Swords size={16} color={theme.colors.textOnAccent} />}
                />
                <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                  {t('arena.fairnessNotice')}
                </Text>
              </SurfaceCard>

              <SurfaceCard>
                <SectionHeader title={t('arena.activePastMatches')} />
                {challengesQuery.isLoading ? <ActivityIndicator color={theme.colors.accentAzure} /> : null}
                {(challengesQuery.data?.items ?? []).length === 0 ? (
                  <EmptyState title={t('arena.noChallengesTitle')} subtitle={t('arena.noChallengesSub')} />
                ) : (
                  <View style={styles.listGap}>
                    {(challengesQuery.data?.items ?? []).map((ch) => (
                      <Pressable
                        key={ch.id}
                        onPress={() => router.push(`/challenge/${ch.id}` as never)}
                        style={[
                          styles.itemRow,
                          rtlRow,
                          { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                        ]}
                      >
                        <View style={{ flex: 1, gap: 3 }}>
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                            {ch.participants.map((p) => p.handle).join(' vs ')}
                          </Text>
                          <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                            {t('arena.matchMeta', {
                              min: ch.difficultyMin,
                              max: ch.difficultyMax,
                              count: ch.problemCount,
                              mins: ch.durationMinutes,
                              status: localizeChallengeStatus(ch.status, locale),
                            })}
                          </Text>
                        </View>
                        {ch.status === 'pending' && ch.myInvitationStatus === 'pending' ? (
                          <View style={[rtlRow, { gap: 6 }]}>
                            <Pressable
                              onPress={() => respondChallenge.mutate({ id: ch.id, decision: 'accept' })}
                              style={[styles.miniBtn, { backgroundColor: theme.colors.success }]}
                            >
                              <Check size={14} color={theme.colors.textOnAccent} />
                            </Pressable>
                            <Pressable
                              onPress={() => respondChallenge.mutate({ id: ch.id, decision: 'decline' })}
                              style={[styles.miniBtn, { backgroundColor: theme.colors.danger }]}
                            >
                              <X size={14} color={theme.colors.textOnAccent} />
                            </Pressable>
                          </View>
                        ) : (
                          <Text style={{ color: theme.colors.accentAzure, fontWeight: '700', fontSize: 12 }}>
                            {t('common.open')}
                          </Text>
                        )}
                      </Pressable>
                    ))}
                  </View>
                )}
              </SurfaceCard>
            </>
          )
        ) : null}

        {/* FRIENDS */}
        {socialBackendEnabled && segment === 'friends' ? (
          mode !== 'authenticated' ? (
            <EmptyState
              icon={<Users size={22} color={theme.colors.accentAzure} />}
              title={t('arena.signInRequiredTitle')}
              subtitle={t('arena.signInFriendsSub')}
              actionLabel={t('arena.signInNowBtn')}
              onAction={() => void signInWithCodeforces()}
            />
          ) : (
            <>
              <SurfaceCard>
                <SectionHeader title={t('arena.addFriend')} />
                <View style={[styles.rowGap, rtlRow]}>
                  <TextInput
                    value={friendHandleInput}
                    onChangeText={setFriendHandleInput}
                    placeholder={t('arena.friendPlaceholder')}
                    placeholderTextColor={theme.colors.textMuted}
                    autoCapitalize="none"
                    style={[
                      styles.input,
                      {
                        flex: 1,
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor: theme.colors.borderStrong,
                        color: theme.colors.textPrimary,
                        textAlign: isRTL ? 'right' : 'left',
                      },
                    ]}
                  />
                  <Pressable
                    onPress={() => sendFriendReq.mutate()}
                    disabled={friendHandleInput.trim().length < 2}
                    style={[styles.iconActionBtn, { backgroundColor: theme.colors.accentPrimary }]}
                  >
                    <UserPlus size={18} color={theme.colors.textOnAccent} />
                  </Pressable>
                </View>
              </SurfaceCard>

              {(friendsQuery.data?.incomingRequests ?? []).length > 0 ? (
                <SurfaceCard>
                  <SectionHeader title={t('arena.incomingRequests')} />
                  {(friendsQuery.data?.incomingRequests ?? []).map((req) => (
                    <View
                      key={req.id}
                      style={[styles.itemRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
                    >
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                        {req.handle} ({req.rating ?? t('common.unrated')})
                      </Text>
                      <View style={[rtlRow, { gap: 6 }]}>
                        <Pressable
                          onPress={() => respondFriendReq.mutate({ id: req.id, decision: 'accept' })}
                          style={[styles.miniBtn, { backgroundColor: theme.colors.success }]}
                        >
                          <Check size={14} color={theme.colors.textOnAccent} />
                        </Pressable>
                        <Pressable
                          onPress={() => respondFriendReq.mutate({ id: req.id, decision: 'reject' })}
                          style={[styles.miniBtn, { backgroundColor: theme.colors.danger }]}
                        >
                          <X size={14} color={theme.colors.textOnAccent} />
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </SurfaceCard>
              ) : null}

              <SurfaceCard>
                <SectionHeader title={t('arena.friendsCount', { n: friendsQuery.data?.friends.length ?? 0 })} />
                {(friendsQuery.data?.friends ?? []).length === 0 ? (
                  <EmptyState title={t('arena.noFriendsTitle')} subtitle={t('arena.noFriendsSub')} />
                ) : (
                  <View style={styles.listGap}>
                    {(friendsQuery.data?.friends ?? []).map((f) => (
                      <Pressable
                        key={f.id}
                        onPress={() => router.push(`/user/${encodeURIComponent(f.handle)}` as never)}
                        style={[styles.itemRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>{f.handle}</Text>
                          <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                            {t('arena.ratingMeta', {
                              rating: f.rating ?? t('common.unrated'),
                              rank: f.rank ?? t('common.unrated'),
                            })}
                          </Text>
                        </View>
                        <Pressable
                          onPress={() => {
                            setOpponentHandle(f.handle);
                            setSegment('challenges');
                          }}
                          style={[styles.pillAction, rtlRow, { backgroundColor: theme.colors.accentPrimaryMuted }]}
                        >
                          <Swords size={13} color={theme.colors.accentAzure} />
                          <Text style={{ color: theme.colors.accentAzure, fontSize: 11, fontWeight: '700' }}>
                            {t('arena.duelBtn')}
                          </Text>
                        </Pressable>
                      </Pressable>
                    ))}
                  </View>
                )}
              </SurfaceCard>
            </>
          )
        ) : null}

        {/* SQUADS */}
        {socialBackendEnabled && segment === 'squads' ? (
          mode !== 'authenticated' ? (
            <EmptyState
              icon={<Trophy size={22} color={theme.colors.accentGold} />}
              title={t('arena.signInRequiredTitle')}
              subtitle={t('arena.signInSquadsSub')}
              actionLabel={t('arena.signInNowBtn')}
              onAction={() => void signInWithCodeforces()}
            />
          ) : (
            <>
              <SurfaceCard>
                <SectionHeader title={t('arena.createSquad')} />
                <View style={[styles.rowGap, rtlRow]}>
                  <TextInput
                    value={squadName}
                    onChangeText={setSquadName}
                    placeholder={t('arena.squadNamePlaceholder')}
                    placeholderTextColor={theme.colors.textMuted}
                    style={[
                      styles.input,
                      {
                        flex: 1,
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor: theme.colors.borderStrong,
                        color: theme.colors.textPrimary,
                        textAlign: isRTL ? 'right' : 'left',
                      },
                    ]}
                  />
                  <Pressable
                    onPress={() => createSquad.mutate()}
                    disabled={squadName.trim().length < 2}
                    style={[styles.iconActionBtn, { backgroundColor: theme.colors.accentPrimary }]}
                  >
                    <Plus size={18} color={theme.colors.textOnAccent} />
                  </Pressable>
                </View>

                <SectionHeader title={t('arena.joinSquad')} />
                <View style={[styles.rowGap, rtlRow]}>
                  <TextInput
                    value={inviteCode}
                    onChangeText={setInviteCode}
                    placeholder={t('arena.inviteCodePlaceholder')}
                    placeholderTextColor={theme.colors.textMuted}
                    autoCapitalize="characters"
                    style={[
                      styles.input,
                      {
                        flex: 1,
                        backgroundColor: theme.colors.surfaceSubtle,
                        borderColor: theme.colors.borderStrong,
                        color: theme.colors.textPrimary,
                        textAlign: isRTL ? 'right' : 'left',
                      },
                    ]}
                  />
                  <Pressable
                    onPress={() => joinSquad.mutate()}
                    disabled={inviteCode.trim().length < 4}
                    style={[styles.iconActionBtn, { backgroundColor: theme.colors.accentCyan }]}
                  >
                    <Users size={18} color="#070A10" />
                  </Pressable>
                </View>
              </SurfaceCard>

              <SurfaceCard>
                <SectionHeader title={t('arena.mySquads')} />
                {(squadsQuery.data?.mySquads ?? []).length === 0 ? (
                  <EmptyState title={t('arena.noSquadsTitle')} subtitle={t('arena.noSquadsSub')} />
                ) : (
                  <View style={styles.listGap}>
                    {(squadsQuery.data?.mySquads ?? []).map((sq) => (
                      <Pressable
                        key={sq.id}
                        onPress={() => router.push(`/squad/${sq.id}` as never)}
                        style={[styles.itemRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>{sq.name}</Text>
                          <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                            {t('arena.squadMeta', { members: sq.memberCount, goal: sq.weeklyGoalSolves })}
                            {sq.inviteCode ? ` · ${sq.inviteCode}` : ''}
                          </Text>
                        </View>
                        <Text style={{ color: theme.colors.accentAzure, fontWeight: '700', fontSize: 12 }}>
                          {t('common.open')}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </SurfaceCard>
            </>
          )
        ) : null}

        {/* LEADERBOARDS */}
        {socialBackendEnabled && segment === 'leaderboards' ? (
          <SurfaceCard>
            <SegmentedControl<'weekly' | 'monthly' | 'friends' | 'squads'>
              value={lbScope}
              onChange={setLbScope}
              options={[
                { key: 'weekly', label: t('arena.lbWeekly') },
                { key: 'monthly', label: t('arena.lbMonthly') },
                { key: 'friends', label: t('arena.lbFriends') },
                { key: 'squads', label: t('arena.lbSquads') },
              ]}
            />
            {leaderboardQuery.isLoading ? <ActivityIndicator color={theme.colors.accentAzure} /> : null}
            {(leaderboardQuery.data?.entries ?? []).length === 0 ? (
              <EmptyState title={t('arena.noLeaderboard')} />
            ) : (
              <View style={styles.listGap}>
                {(leaderboardQuery.data?.entries ?? []).map((e) => (
                  <View
                    key={`${e.position}-${e.handle ?? e.name}`}
                    style={[styles.itemRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
                  >
                    <Text style={{ color: e.position <= 3 ? theme.colors.accentGold : theme.colors.textMuted, fontWeight: '700', width: 28 }}>
                      #{e.position}
                    </Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                        {e.handle ?? e.name}
                      </Text>
                      <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                        {e.divisionName ?? ''} · {t('common.solvedCount', { n: formatNumber(e.solvedInWindow ?? e.totalSolves7d ?? 0) })}
                      </Text>
                    </View>
                    <Text style={{ color: theme.colors.accentAzure, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                      {e.ascentIndex ?? e.avgAscentIndex ?? 0}
                    </Text>
                  </View>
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
  heroTitle: { ...TYPOGRAPHY.h2 },
  heroDesc: { ...TYPOGRAPHY.body },
  pillarGrid: { gap: SPACING.sm },
  pillarCard: {
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  pillarIcon: {
    width: 38,
    height: 38,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillarDesc: { ...TYPOGRAPHY.micro },
  btnRow: { gap: SPACING.sm, flexWrap: 'wrap', marginTop: 4 },
  input: {
    minHeight: 44,
    borderRadius: RADII.sm,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    ...TYPOGRAPHY.body,
  },
  smallInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: RADII.sm,
    borderWidth: 1,
    paddingHorizontal: SPACING.sm,
    textAlign: 'center',
    ...TYPOGRAPHY.caption,
  },
  rowGap: { gap: SPACING.sm, alignItems: 'center' },
  iconActionBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listGap: { gap: SPACING.sm },
  itemRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  rowTitle: { ...TYPOGRAPHY.bodyStrong },
  miniBtn: { width: 34, height: 34, borderRadius: RADII.sm, alignItems: 'center', justifyContent: 'center' },
  pillAction: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.pill,
  },
});
