import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../src/providers/ThemeProvider';
import { useI18n } from '../src/providers/I18nProvider';
import { useAuth } from '../src/providers/AuthProvider';
import { useLocalCore } from '../src/providers/LocalCoreProvider';
import { apiFetch } from '../src/lib/api-client';
import { EmptyState, ScreenHeader, SurfaceCard } from '../src/components/UiPrimitives';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
  origin?: 'local' | 'cloud';
  achievementAr?: { title: string; body: string };
}

export default function NotificationsScreen() {
  const { theme } = useTheme();
  const { t, locale, formatDate, rtlRow, rtlText } = useI18n();
  const { mode, socialBackendEnabled, activeHandle, timezone } = useAuth();
  const { repo, bumpDataRevision, dataRevision } = useLocalCore();
  const router = useRouter();
  const qc = useQueryClient();

  const query = useQuery<{ unreadCount: number; items: NotificationItem[] }>({
    queryKey: ['notifications-hybrid', activeHandle, mode, socialBackendEnabled, dataRevision],
    enabled: Boolean(activeHandle && repo),
    queryFn: async () => {
      const localRes = await repo!.listLocalNotifications(activeHandle!);
      const combined: NotificationItem[] = localRes.items.map((n) => ({ ...n, origin: 'local' }));
      if (mode === 'authenticated' && socialBackendEnabled) {
        try {
          const cloudRes = await apiFetch<{ items: NotificationItem[] }>('/api/v1/notifications');
          for (const cn of cloudRes.items) {
            combined.push({ ...cn, origin: 'cloud' });
          }
        } catch {
          // Offline or cloud unreachable: local notifications remain available
        }
      }
      combined.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return {
        unreadCount: combined.filter((n) => !n.isRead).length,
        items: combined,
      };
    },
  });

  const markRead = useMutation({
    mutationFn: async (item: NotificationItem) => {
      if (item.origin === 'cloud' && socialBackendEnabled) {
        await apiFetch(`/api/v1/notifications/${item.id}/read`, { method: 'POST' }).catch(() => {});
      } else if (repo) {
        await repo.markLocalNotificationRead(item.id);
      }
    },
    onSuccess: () => {
      bumpDataRevision();
      qc.invalidateQueries({ queryKey: ['notifications-hybrid'] });
    },
  });

  const markAllRead = useMutation({
    mutationFn: async () => {
      if (repo && activeHandle) {
        await repo.markAllLocalNotificationsRead(activeHandle);
      }
      if (mode === 'authenticated' && socialBackendEnabled) {
        await apiFetch('/api/v1/notifications/read-all', { method: 'POST' }).catch(() => {});
      }
    },
    onSuccess: () => {
      bumpDataRevision();
      qc.invalidateQueries({ queryKey: ['notifications-hybrid'] });
    },
  });

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScreenHeader
          title={t('profile.notifications')}
          onBack={() => router.back()}
          rightSlot={
            (query.data?.unreadCount ?? 0) > 0 ? (
              <Pressable
                onPress={() => markAllRead.mutate()}
                accessibilityRole="button"
                style={[styles.readAllBtn, rtlRow, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
              >
                <CheckCheck size={15} color={theme.colors.accentAzure} />
                <Text style={{ color: theme.colors.accentAzure, fontSize: 12, fontWeight: '700' }}>
                  {t('notifications.readAll')}
                </Text>
              </Pressable>
            ) : null
          }
        />

        {query.isLoading ? (
          <ActivityIndicator size="large" color={theme.colors.accentAzure} />
        ) : (query.data?.items ?? []).length === 0 ? (
          <EmptyState
            icon={<Bell size={22} color={theme.colors.accentAzure} />}
            title={t('notifications.emptyTitle')}
            subtitle={t('notifications.emptySub')}
          />
        ) : (
          <View style={{ gap: SPACING.sm }}>
            {(query.data?.items ?? []).map((n) => {
              const showArabicAchievement = locale === 'ar' && n.origin === 'local' && n.type === 'achievement_unlocked';
              const title = showArabicAchievement
                ? n.achievementAr
                  ? t('notifications.achievementUnlocked', { name: n.achievementAr.title })
                  : t('notifications.newAchievement')
                : n.title;
              const body = showArabicAchievement ? n.achievementAr?.body : n.body;
              return (
                <Pressable
                  key={`${n.origin}-${n.id}`}
                  accessibilityRole="button"
                  onPress={() => {
                    if (!n.isRead) markRead.mutate(n);
                    if (typeof n.data.challengeId === 'string') {
                      router.push(`/challenge/${n.data.challengeId}` as never);
                    }
                  }}
                >
                  <SurfaceCard elevated={!n.isRead}>
                    <View style={[rtlRow, { alignItems: 'flex-start', gap: SPACING.sm }]}>
                      <Bell size={16} color={n.isRead ? theme.colors.textMuted : theme.colors.accentGold} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>{title}</Text>
                        {body ? <Text style={[{ color: theme.colors.textSecondary, fontSize: 12.5 }, rtlText]}>{body}</Text> : null}
                        <Text style={[{ color: theme.colors.textMuted, fontSize: 10.5 }, rtlText]}>{formatDate(n.createdAt, timezone)}</Text>
                      </View>
                    </View>
                  </SurfaceCard>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  readAllBtn: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  rowTitle: { ...TYPOGRAPHY.bodyStrong },
});
