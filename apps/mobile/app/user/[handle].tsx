import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react-native';
import { SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type { CodeforcesRankInfo } from '@anodos/shared';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { useLocalCore } from '../../src/providers/LocalCoreProvider';
import { loadLocalPublicProfile } from '../../src/local/local-queries';
import { EmptyState, ScreenHeader, StatTile, SurfaceCard } from '../../src/components/UiPrimitives';

export default function PublicUserScreen() {
  const { theme } = useTheme();
  const { t, locale, rtlRow, rtlText, formatNumber } = useI18n();
  const { timezone } = useAuth();
  const { repo, syncService } = useLocalCore();
  const router = useRouter();
  const { handle } = useLocalSearchParams<{ handle: string }>();

  const query = useQuery<{
    isPrivate: boolean;
    handle?: string;
    displayName: string;
    rankInfo?: CodeforcesRankInfo | null;
    shareCardStats?: {
      handle: string;
      rating: number | null;
      maxRating: number | null;
      rank: string | null;
      uniqueSolvedCount: number;
      currentStreak: number | null;
      contestsParticipated: number;
    };
  }>({
    queryKey: ['public-user-local', handle, timezone],
    enabled: Boolean(handle && repo && syncService),
    queryFn: () => loadLocalPublicProfile(repo!, syncService!, String(handle), timezone),
  });

  const data = query.data;
  const rankLabel = data?.rankInfo
    ? locale === 'ar'
      ? data.rankInfo.labelAr
      : data.rankInfo.label
    : data?.shareCardStats?.rank ?? t('common.unrated');

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader title={String(handle ?? '')} onBack={() => router.back()} />

        {query.isLoading ? <ActivityIndicator size="large" color={theme.colors.accentAzure} /> : null}

        {data?.isPrivate ? (
          <EmptyState
            icon={<Lock size={24} color={theme.colors.textMuted} />}
            title={t('profile.privateProfileTitle')}
            subtitle={t('profile.privateProfileSub')}
          />
        ) : data?.shareCardStats ? (
          <SurfaceCard variant="hero">
            <Text style={[styles.displayName, { color: theme.colors.textPrimary }, rtlText]}>{data.displayName}</Text>
            <Text style={[{ color: theme.colors.accentGold, fontSize: 12, fontWeight: '700' }, rtlText]}>
              {rankLabel}
            </Text>
            <View style={[styles.row, rtlRow]}>
              <StatTile
                label={t('home.currentRating')}
                value={data.shareCardStats.rating !== null ? formatNumber(data.shareCardStats.rating) : '—'}
                accentColor={theme.colors.accentAzure}
              />
              <StatTile
                label={t('home.maxRating')}
                value={data.shareCardStats.maxRating !== null ? formatNumber(data.shareCardStats.maxRating) : '—'}
                accentColor={theme.colors.accentGold}
              />
            </View>
            <View style={[styles.row, rtlRow]}>
              <StatTile
                label={t('analytics.uniqueSolved')}
                value={formatNumber(data.shareCardStats.uniqueSolvedCount)}
              />
              <StatTile
                label={t('home.currentStreak')}
                value={
                  data.shareCardStats.currentStreak !== null
                    ? t('common.daysShort', { n: data.shareCardStats.currentStreak })
                    : '—'
                }
              />
              <StatTile
                label={t('analytics.contestsPlayed')}
                value={formatNumber(data.shareCardStats.contestsParticipated)}
              />
            </View>
          </SurfaceCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg },
  displayName: { ...TYPOGRAPHY.h1 },
  row: { gap: SPACING.sm },
});
