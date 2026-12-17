import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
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
  Calendar,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Database,
  LogOut,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  Swords,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type { CfUserProfile, CodeforcesRankInfo } from '@anodos/shared';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { loadLocalPublicProfile } from '../../src/local/local-queries';
import { AnodosLogo } from '../../src/components/AnodosLogo';
import { ShareImageSheet } from '../../src/components/ShareImageSheet';
import { ArchitecturalPattern } from '../../src/components/ArchitecturalPattern';
import {
  ActionButton,
  PillBadge,
  SectionHeader,
  StatTile,
  SurfaceCard,
} from '../../src/components/UiPrimitives';

interface PublicProfileResponse {
  isPrivate: boolean;
  displayName: string;
  isCfVerified: boolean;
  profile: CfUserProfile;
  rankInfo: CodeforcesRankInfo | null;
  shareCardStats: {
    handle: string;
    rating: number | null;
    maxRating: number | null;
    rank: string | null;
    uniqueSolvedCount: number;
    avgDifficulty: number | null;
    currentStreak: number | null;
    longestStreak: number | null;
    activeDaysTotal: number | null;
    contestsParticipated: number;
    verifiedAt: string | null;
  };
}

export default function ProfileScreen() {
  const { theme } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const { mode, socialBackendEnabled, user, activeHandle, timezone, signOut, signInWithCodeforces } = useAuth();
  const { repo, syncService, cfDataRevision } = useLocalCore();
  const router = useRouter();
  const [showShare, setShowShare] = useState(false);
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const query = useQuery<PublicProfileResponse>({
    queryKey: ['profile-local', activeHandle, timezone, 'catalog-v3', cfDataRevision],
    enabled: Boolean(activeHandle && repo && syncService),
    placeholderData: keepLocalSnapshot(activeHandle, timezone),
    queryFn: async () => {
      const data = await loadLocalPublicProfile(repo!, syncService!, activeHandle!, timezone);
      return {
        ...data,
        displayName: user?.displayName ?? data.displayName,
        isCfVerified: mode === 'authenticated',
      };
    },
  });

  const stats = query.data?.shareCardStats;
  const rankInfo = query.data?.rankInfo;
  const rankLabel = rankInfo
    ? locale === 'ar'
      ? rankInfo.labelAr
      : rankInfo.label
    : stats?.rank ?? t('common.unrated');

  const card = useQuery({
    queryKey: ['share-image', activeHandle, timezone, cfDataRevision],
    enabled: Boolean(showShare && repo && activeHandle),
    queryFn: async () => {
      const [history, achievements] = await Promise.all([
        repo!.getRatingHistory(activeHandle!),
        repo!.getAchievements(activeHandle!),
      ]);
      return { history: [...history].sort((a,b) => a.ratingUpdateTimeSeconds-b.ratingUpdateTimeSeconds),
        featured: achievements.items.filter(item => item.isFeatured && item.unlocked).slice(0,2) };
    },
  });
  const latest = card.data?.history.at(-1);
  const first = card.data?.history.at(0);
  const ar = locale === 'ar';
  const imageStats = stats ? [
    ...(stats.rating === null ? [] : [(ar ? 'التقييم ' : 'Rating ') + formatNumber(stats.rating) +
      (latest ? '  (' + (latest.newRating-latest.oldRating >= 0 ? '+' : '') + (latest.newRating-latest.oldRating) + ')' : '')]),
    (ar ? 'مسائل فريدة ' : 'Unique solves ') + formatNumber(stats.uniqueSolvedCount),
    ...(stats.currentStreak === null ? [] : [(ar ? 'الاستمرارية ' : 'Streak ') + formatNumber(stats.currentStreak)]),
    ...(first && latest ? [new Date(first.ratingUpdateTimeSeconds*1000).toLocaleDateString(locale,{timeZone:timezone}) + ' — ' +
      new Date(latest.ratingUpdateTimeSeconds*1000).toLocaleDateString(locale,{timeZone:timezone})] : []),
    ...(card.data?.featured.map(item => ar ? item.titleAr : item.titleEn) ?? []),
  ] : [];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.title, { color: theme.colors.textPrimary }, rtlText]}>{t('profile.title')}</Text>


        {/* Dignified Local-First Workspace Banner (NEVER frames Guest as degraded) */}
        {mode === 'guest' ? (
          <SurfaceCard variant="elevated">
            <View style={{ gap: SPACING.sm }}>
              <View style={[styles.rowBetween, rtlRow]}>
                <PillBadge
                  label={t('profile.workspaceLocalBadge')}
                  tone="cyan"
                  icon={<Database size={11} color={theme.colors.accentCyan} />}
                />
              </View>
              <Text style={[styles.guestTitle, { color: theme.colors.textPrimary }, rtlText]}>
                {t('profile.localActiveTitle')}
              </Text>
              <Text style={[styles.guestSub, { color: theme.colors.textSecondary }, rtlText]}>
                {t('profile.localActiveSub')}
              </Text>
              {process.env.EXPO_PUBLIC_LOCAL_ONLY!=='1' && <Text style={[styles.guestHint, { color: theme.colors.textMuted }, rtlText]}>
                {t('profile.optionalCloudHint')}
              </Text>}
              <View style={[styles.btnRow, rtlRow]}>
                <ActionButton
                  label={t('profile.switchHandle')}
                  onPress={() => router.push('/onboarding')}
                  variant="ghost"
                  icon={<RefreshCw size={15} color={theme.colors.textPrimary} />}
                  style={{ flex: 1, minWidth: 168 }}
                />
                {process.env.EXPO_PUBLIC_LOCAL_ONLY==='1' ? null : socialBackendEnabled ? (
                  <ActionButton
                    label={t('onboarding.oidcAction')}
                    onPress={() => void signInWithCodeforces()}
                    variant="secondary"
                    icon={<ShieldCheck size={15} color={theme.colors.accentAzure} />}
                    style={{ flex: 1, minWidth: 196 }}
                  />
                ) : (
                  <ActionButton
                    label={t('arena.enableCloudBtn')}
                    onPress={() => router.push('/settings' as never)}
                    variant="secondary"
                    icon={<Cloud size={15} color={theme.colors.accentAzure} />}
                    style={{ flex: 1, minWidth: 196 }}
                  />
                )}
              </View>
            </View>
          </SurfaceCard>
        ) : null}

        {query.isLoading && !stats ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={theme.colors.accentAzure} />
          </View>
        ) : null}

        {/* Collector-Grade Shareable ANODOS Telemetry Card */}
        {stats ? (
          <SurfaceCard variant="hero" style={{ borderColor: theme.colors.goldBorder }}>
            <ArchitecturalPattern variant="hero" />
            <View style={[styles.shareCardHeader, rtlRow]}>
              <View style={[rtlRow, { alignItems: 'center', gap: 12, flex: 1 }]}>
                <AnodosLogo size={42} variant="icon" />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.cardHandle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                    {stats.handle}
                  </Text>
                  <Text
                    style={[
                      styles.cardRank,
                      {
                        color: theme.colors.accentGold,
                        letterSpacing: isRTL ? 0 : 0.9,
                      },
                      rtlText,
                    ]}
                  >
                    {rankLabel}
                  </Text>
                </View>
              </View>
              {user?.isCfVerified ? (
                <PillBadge
                  label={t('profile.verifiedBadge')}
                  tone="success"
                  icon={<ShieldCheck size={11} color={theme.colors.success} />}
                />
              ) : (
                <PillBadge label="ANODOS" tone="gold" />
              )}
            </View>

            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('home.currentRating')}
                value={stats.rating !== null ? formatNumber(stats.rating) : '—'}
                accentColor={theme.colors.accentAzure}
              />
              <StatTile
                label={t('home.maxRating')}
                value={stats.maxRating !== null ? formatNumber(stats.maxRating) : '—'}
                accentColor={theme.colors.accentGold}
              />
            </View>

            <View style={[styles.tileRow, rtlRow]}>
              <StatTile
                label={t('analytics.uniqueSolved')}
                value={formatNumber(stats.uniqueSolvedCount)}
              />
              <StatTile
                label={t('home.currentStreak')}
                value={t('common.daysShort', { n: formatNumber(stats.currentStreak ?? 0) })}
                accentColor={theme.colors.accentCyan}
              />
              <StatTile
                label={t('analytics.contestsPlayed')}
                value={formatNumber(stats.contestsParticipated)}
              />
            </View>

            <ActionButton
              label={t('profile.shareCard')}
              onPress={() => setShowShare(true)}
              variant="primary"
              icon={<Share2 size={16} color={theme.colors.textOnAccent} />}
            />
          </SurfaceCard>
        ) : null}

        {/* Workspace & Identity Menu */}
        <SurfaceCard>
          <SectionHeader title={t('profile.workspaceSection')} />
          {[
            { label: t('profile.arenaSocial'), icon: Swords, route: '/arena', accent: theme.colors.brandPrimary },
            { label: t('profile.achievements'), icon: Award, route: '/achievements', accent: theme.colors.brandSecondary },
            { label: t('analytics.viewCalendar'), icon: Calendar, route: '/calendar', accent: theme.colors.accentCyan },
            { label: t('profile.notifications'), icon: Bell, route: '/notifications', accent: theme.colors.brandPrimary },
            { label: t('profile.settings'), icon: Settings, route: '/settings', accent: theme.colors.textSecondary },
          ].filter(item=>item.route!=='/arena' || process.env.EXPO_PUBLIC_LOCAL_ONLY!=='1').map((item) => {
            const Icon = item.icon;
            return (
              <Pressable
                key={item.route}
                accessibilityRole="button"
                onPress={() => router.push(item.route as never)}
                style={({ pressed }) => [
                  styles.menuRow,
                  rtlRow,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.76 : 1,
                  },
                ]}
              >
                <View style={[styles.menuIconWrap, { backgroundColor: `${item.accent}1A` }]}>
                  <Icon size={17} color={item.accent} />
                </View>
                <Text style={[styles.menuLabel, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                  {item.label}
                </Text>
                <Chevron size={16} color={theme.colors.textMuted} />
              </Pressable>
            );
          })}

          {mode === 'authenticated' ? (
            <ActionButton
              label={t('profile.signOut')}
              onPress={async () => {
                await signOut();
                router.replace('/onboarding');
              }}
              variant="danger"
              icon={<LogOut size={16} color={theme.colors.danger} />}
            />
          ) : null}
        </SurfaceCard>
      </ScrollView>
      {showShare && stats ? <ShareImageSheet title={ar ? 'رحلة الصعود' : 'Progress journey'}
        close={() => setShowShare(false)} handle={stats.handle} stats={imageStats}
        rating={card.data?.history.map(item => item.newRating)} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  title: { ...TYPOGRAPHY.h1 },
  rowBetween: { justifyContent: 'space-between', alignItems: 'center' },
  guestTitle: { ...TYPOGRAPHY.h3 },
  guestSub: { ...TYPOGRAPHY.caption },
  guestHint: { ...TYPOGRAPHY.micro },
  btnRow: { gap: SPACING.sm, flexWrap: 'wrap', marginTop: 4 },
  shareCardHeader: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  cardHandle: { ...TYPOGRAPHY.h2 },
  cardRank: { ...TYPOGRAPHY.micro, fontWeight: '700' },
  tileRow: { gap: SPACING.sm },
  menuRow: {
    minHeight: 54,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    gap: SPACING.md,
  },
  menuIconWrap: {
    width: 34,
    height: 34,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuLabel: { ...TYPOGRAPHY.bodyStrong },
});
