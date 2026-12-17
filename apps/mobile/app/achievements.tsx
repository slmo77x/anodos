import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pin, Share2 } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../src/providers/ThemeProvider';
import { useI18n } from '../src/providers/I18nProvider';
import { useAuth } from '../src/providers/AuthProvider';
import { useLocalCore } from '../src/providers/LocalCoreProvider';
import { localizeTier } from '../src/i18n/translations';
import { AchievementBadgeIcon } from '../src/components/AchievementBadgeIcon';
import { ShareImageSheet } from '../src/components/ShareImageSheet';
import { ArchitecturalPattern } from '../src/components/ArchitecturalPattern';
import { PillBadge, ScreenHeader, StatTile, SurfaceCard } from '../src/components/UiPrimitives';

interface AchievementItem {
  code: string;
  category: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  tier: 'bronze' | 'silver' | 'gold' | 'obsidian';
  progressValue: number;
  targetValue: number;
  progressPct: number;
  unlocked: boolean;
  unlockedAt: string | null;
  isFeatured: boolean;
}

const CATEGORIES: Array<{ key: string; labelKey: string }> = [
  { key: 'all', labelKey: 'achievements.catAll' },
  { key: 'consistency', labelKey: 'achievements.catConsistency' },
  { key: 'solving', labelKey: 'achievements.catSolving' },
  { key: 'difficulty', labelKey: 'achievements.catDifficulty' },
  { key: 'topics', labelKey: 'achievements.catTopics' },
  { key: 'contests', labelKey: 'achievements.catContests' },
  { key: 'records', labelKey: 'achievements.catRecords' },
  { key: 'archive', labelKey: 'achievements.archive' },
];

export default function AchievementsScreen() {
  const { theme, reducedMotion } = useTheme();
  const { t, locale, rtlRow, rtlText, formatNumber } = useI18n();
  const { activeHandle, timezone } = useAuth();
  const { repo, bumpDataRevision, dataRevision } = useLocalCore();
  const router = useRouter();
  const { award } = useLocalSearchParams<{ award?: string }>();
  const qc = useQueryClient();
  const [cat, setCat] = useState('all');
  const [shareItem, setShareItem] = useState<AchievementItem>();
  const priorUnlock = useRef<{ handle: string | null; count: number } | null>(null);
  const emphasis = useRef(new Animated.Value(1)).current;

  const query = useQuery<{ unlockedCount: number; totalCount: number; items: AchievementItem[]; archived: AchievementItem[] }>({
    queryKey: ['achievements-local', 'catalog-v3', activeHandle, timezone, dataRevision],
    enabled: Boolean(activeHandle && repo),
    queryFn: () => repo!.getAchievements(activeHandle!),
  });
  useEffect(() => {
    if (query.data?.unlockedCount === undefined) return;
    const previous = priorUnlock.current;
    priorUnlock.current = { handle: activeHandle, count: query.data.unlockedCount };
    if (reducedMotion || !previous || previous.handle !== activeHandle || query.data.unlockedCount <= previous.count) return;
    const animation = Animated.sequence([
      Animated.timing(emphasis, { toValue: 1.025, duration: 125, useNativeDriver: true }),
      Animated.timing(emphasis, { toValue: 1, duration: 175, useNativeDriver: true }),
    ]);
    animation.start();
    return () => { animation.stop(); emphasis.setValue(1); };
  }, [activeHandle, emphasis, query.data?.unlockedCount, reducedMotion]);

  const featureMutation = useMutation({
    mutationFn: async (code: string) => {
      if (!repo || !activeHandle) return false;
      return repo.toggleFeaturedAchievement(activeHandle, code);
    },
    onSuccess: () => {
      bumpDataRevision();
      qc.invalidateQueries({ queryKey: ['achievements-local'] });
    },
  });

  const filtered = cat === 'archive' ? (query.data?.archived ?? []) : (query.data?.items ?? []).filter((a) => cat === 'all' || a.category === cat);
  const highlighted = award ? filtered.find(item => item.code === award && item.unlocked) : undefined;
  const displayItems = highlighted ? [highlighted, ...filtered.filter(item => item !== highlighted)] : filtered;
  const completionPct = query.data
    ? Math.round((query.data.unlockedCount / Math.max(1, query.data.totalCount)) * 100)
    : 0;

  const header = (
      <View style={styles.header}>
        <ScreenHeader
          title={t('profile.achievements')}
          subtitle={
            query.data
              ? t('achievements.unlockedProgress', {
                  unlocked: query.data.unlockedCount,
                  total: query.data.totalCount,
                })
              : undefined
          }
          onBack={() => router.back()}
        />

        {query.data ? (
          <Animated.View style={{ transform: [{ scale: emphasis }] }}>
          <SurfaceCard variant="hero">
            <ArchitecturalPattern />
            <View style={[rtlRow, { gap: SPACING.sm }]}>
              <StatTile
                label={t('achievements.unlocked')}
                value={formatNumber(query.data.unlockedCount)}
                accentColor={theme.colors.accentGold}
              />
              <StatTile
                label={t('achievements.completion')}
                value={`${completionPct}%`}
                accentColor={theme.colors.accentAzure}
              />
            </View>
            <View style={[styles.masterTrack, { backgroundColor: theme.colors.surfaceSubtle }]}>
              <View
                style={[
                  styles.masterFill,
                  { width: `${completionPct}%`, backgroundColor: theme.colors.brandPrimary },
                ]}
              />
            </View>
          </SurfaceCard>
          </Animated.View>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.catRow, rtlRow]}>
          {CATEGORIES.map((c) => {
            const active = c.key === cat;
            return (
              <Pressable
                key={c.key}
                onPress={() => setCat(c.key)}
                style={[
                  styles.catChip,
                  {
                    backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surface,
                    borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                  },
                ]}
              >
                <Text style={{ color: active ? theme.colors.textOnAccent : theme.colors.textSecondary, fontSize: 12, fontWeight: '700' }}>
                  {t(c.labelKey)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {query.isLoading ? <ActivityIndicator size="large" color={theme.colors.accentAzure} /> : null}

      </View>
  );
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <FlatList data={displayItems} keyExtractor={item => item.code} ListHeaderComponent={header}
        contentContainerStyle={styles.scroll} initialNumToRender={8} windowSize={5}
        ItemSeparatorComponent={() => <View style={{height:SPACING.sm}} />}
        renderItem={({ item }) => (
            <SurfaceCard
              key={item.code}
              variant={item.unlocked ? 'elevated' : 'default'}
              style={item.unlocked ? { borderColor: theme.colors.goldBorder } : undefined}
            >
              <View style={[styles.badgeRow, rtlRow]}>
                <AchievementBadgeIcon
                  category={item.category}
                  code={item.code}
                  tier={item.tier}
                  unlocked={item.unlocked}
                  size={54}
                />
                <View style={{ flex: 1, gap: 5 }}>
                  <View style={[styles.badgeTop, rtlRow]}>
                    <Text style={[styles.badgeTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                      {locale === 'ar' ? item.titleAr : item.titleEn}
                    </Text>
                    {item.unlocked ? (
                      <>
                      <Pressable accessibilityRole="button" accessibilityLabel={locale === 'ar' ? 'مشاركة الوسام' : 'Share achievement'}
                        onPress={() => setShareItem(item)} style={styles.pinBtn}>
                        <Share2 size={16} color={theme.colors.brandPrimary} />
                      </Pressable>
                      <Pressable
                        onPress={() => featureMutation.mutate(item.code)}
                        style={[
                          styles.pinBtn,
                          {
                            backgroundColor: item.isFeatured
                              ? theme.colors.accentGoldMuted
                              : theme.colors.surfaceSubtle,
                          },
                        ]}
                      >
                        <Pin size={13} color={item.isFeatured ? theme.colors.accentGold : theme.colors.textMuted} />
                      </Pressable>
                      </>
                    ) : null}
                  </View>
                  <Text style={[{ color: theme.colors.textSecondary, fontSize: 12.5, lineHeight: 18 }, rtlText]}>
                    {locale === 'ar' ? item.descriptionAr : item.descriptionEn}
                  </Text>
                  <View style={[styles.track, { backgroundColor: theme.colors.surfaceSubtle }]}>
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${item.progressPct}%`,
                          backgroundColor: item.unlocked ? theme.colors.accentGold : theme.colors.accentAzure,
                        },
                      ]}
                    />
                  </View>
                  <View style={[styles.badgeFooter, rtlRow]}>
                    <PillBadge
                      label={localizeTier(item.tier, locale)}
                      tone={item.unlocked ? 'gold' : 'neutral'}
                    />
                    <Text style={{ color: theme.colors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                      {formatNumber(item.progressValue)} / {formatNumber(item.targetValue)}
                      {item.unlockedAt ? ` · ${t('achievements.unlockedOn', { date: item.unlockedAt.slice(0, 10) })}` : ''}
                    </Text>
                  </View>
                </View>
              </View>
            </SurfaceCard>
          )} />
      {shareItem ? <ShareImageSheet title={locale === 'ar' ? shareItem.titleAr : shareItem.titleEn}
        close={() => setShareItem(undefined)} stats={[locale === 'ar' ? shareItem.descriptionAr : shareItem.descriptionEn,
          ...(shareItem.unlockedAt ? [shareItem.unlockedAt.slice(0,10)] : [])]} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { gap:SPACING.md, paddingBottom:SPACING.md },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  masterTrack: { height: 7, borderRadius: RADII.pill, overflow: 'hidden' },
  masterFill: { height: '100%', borderRadius: RADII.pill },
  catRow: { gap: 8, paddingVertical: 4 },
  catChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: RADII.pill, borderWidth: 1 },
  badgeRow: { gap: SPACING.md, alignItems: 'center' },
  badgeTop: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  badgeTitle: { ...TYPOGRAPHY.bodyStrong },
  pinBtn: { width: 44, height: 44, borderRadius: RADII.sm, alignItems: 'center', justifyContent: 'center' },
  track: { height: 6, borderRadius: RADII.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: RADII.pill },
  badgeFooter: { alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' },
});
