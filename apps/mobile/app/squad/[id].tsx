import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Crown, Users } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { apiFetch } from '../../src/lib/api-client';
import { ScreenHeader, SectionHeader, StatTile, SurfaceCard } from '../../src/components/UiPrimitives';

interface SquadDetailResponse {
  squad: {
    id: string;
    name: string;
    description: string;
    visibility: string;
    inviteCode?: string;
    myRole: string | null;
    weeklyGoalSolves: number;
    squadWeeklySolves: number;
    weeklyGoalPct: number;
  };
  leaderboard: Array<{
    userId: string;
    handle: string;
    displayName: string;
    role: string;
    rating: number | null;
    weeklySolves: number;
    activeDays7d: number;
    ascentIndex: number;
  }>;
}

export default function SquadDetailScreen() {
  const { theme } = useTheme();
  const { t, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const { isReady, socialBackendEnabled } = useAuth();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const query = useQuery<SquadDetailResponse>({
    queryKey: ['squad-detail', id],
    enabled: Boolean(id) && isReady && socialBackendEnabled,
    queryFn: () => apiFetch(`/api/v1/social/squads/${id}`),
  });

  const data = query.data;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader
          title={data?.squad.name ?? t('arena.squads')}
          subtitle={
            data?.squad.inviteCode ? t('arena.inviteCodeLabel', { code: data.squad.inviteCode }) : undefined
          }
          onBack={() => router.back()}
        />

        {query.isLoading ? <ActivityIndicator size="large" color={theme.colors.accentAzure} /> : null}

        {data ? (
          <>
            <SurfaceCard variant="hero">
              {data.squad.description ? (
                <Text style={[{ color: theme.colors.textSecondary, fontSize: 13 }, rtlText]}>
                  {data.squad.description}
                </Text>
              ) : null}
              <View style={[styles.row, rtlRow]}>
                <StatTile
                  label={t('arena.squadMembers')}
                  value={formatNumber(data.leaderboard.length)}
                  accentColor={theme.colors.accentAzure}
                />
                <StatTile
                  label={t('home.weeklyGoal')}
                  value={`${data.squad.squadWeeklySolves}/${data.squad.weeklyGoalSolves}`}
                  accentColor={theme.colors.accentGold}
                />
              </View>
              <View style={[styles.track, { backgroundColor: theme.colors.surfaceSubtle }]}>
                <View
                  style={[
                    styles.fill,
                    { width: `${Math.max(2, data.squad.weeklyGoalPct)}%`, backgroundColor: theme.colors.accentPrimary },
                  ]}
                />
              </View>
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader title={t('arena.squadLeaderboard')} />
              <View style={{ gap: SPACING.sm }}>
                {data.leaderboard.map((m, i) => (
                  <Pressable
                    key={m.userId}
                    onPress={() => router.push(`/user/${encodeURIComponent(m.handle)}` as never)}
                    style={[
                      styles.memberRow,
                      rtlRow,
                      { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                    ]}
                  >
                    <Text style={[styles.pos, { color: i === 0 ? theme.colors.accentGold : theme.colors.textMuted }]}>
                      #{i + 1}
                    </Text>
                    <View style={{ flex: 1 }}>
                      <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                        <Text style={[styles.handle, { color: theme.colors.textPrimary }]}>{m.handle}</Text>
                        {m.role === 'owner' ? (
                          <Crown size={13} color={theme.colors.accentGold} />
                        ) : (
                          <Users size={12} color={theme.colors.textMuted} />
                        )}
                      </View>
                      <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, rtlText]}>
                        {t('arena.squadMemberMeta', {
                          rating: m.rating ?? '—',
                          solved: m.weeklySolves,
                          days: m.activeDays7d,
                        })}
                      </Text>
                    </View>
                    <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
                      <Text style={{ color: theme.colors.accentAzure, fontWeight: '700', fontSize: 15, fontVariant: ['tabular-nums'] }}>
                        {m.ascentIndex}
                      </Text>
                      <Text style={{ color: theme.colors.textMuted, fontSize: 10 }}>{t('arena.indexLabel')}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>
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
  row: { gap: SPACING.sm },
  track: { height: 8, borderRadius: RADII.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: RADII.pill },
  memberRow: {
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  pos: { width: 28, fontWeight: '700', fontSize: 14, fontVariant: ['tabular-nums'] },
  handle: { ...TYPOGRAPHY.bodyStrong },
});
