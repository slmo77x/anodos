import React from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, ExternalLink, XCircle } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type { DailyActivityDetail } from '@anodos/local-core';
import { useTheme } from '../providers/ThemeProvider';
import { useI18n } from '../providers/I18nProvider';
import { useLocalCore } from '../providers/LocalCoreProvider';
import { localizeSessionStatus, localizeVerdict } from '../i18n/translations';
import { DetailSheet } from './DetailSheet';
import { PillBadge, StatTile } from './UiPrimitives';

/**
 * Interactive SQLite-backed Daily Activity Detail Sheet.
 * Opened whenever the user taps a day in ActivityHeatmap or Activity Calendar.
 */
export function DailyActivitySheet({
  handle,
  localDate,
  timezone,
  onClose,
}: {
  handle: string | null;
  localDate: string | null;
  timezone: string;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const { t, locale, rtlRow, rtlText, formatNumber } = useI18n();
  const { repo } = useLocalCore();

  const detailQuery = useQuery<DailyActivityDetail>({
    queryKey: ['daily-activity-detail', handle, localDate, timezone],
    enabled: Boolean(handle && localDate && repo),
    queryFn: () => repo!.getDailyActivityDetail(handle!, localDate!, timezone),
  });

  const detail = detailQuery.data;

  return (
    <DetailSheet
      testID="daily-activity-sheet"
      visible={localDate !== null}
      onClose={onClose}
      title={localDate ? t('charts.dayActivityTitle', { date: localDate }) : ''}
      subtitle={
        detail
          ? t('charts.dayActivitySub', {
              solved: formatNumber(detail.uniqueSolvedCount),
              subs: formatNumber(detail.submissionsCount),
              sessions: formatNumber(detail.practiceSessions.length),
            })
          : undefined
      }
    >
      {detailQuery.isLoading ? (
        <View style={{ paddingVertical: 24, alignItems: 'center' }}>
          <ActivityIndicator color={theme.colors.brandPrimary} />
        </View>
      ) : detail ? (
        <>
          <View style={[styles.tileRow, rtlRow]}>
            <StatTile
              label={t('analytics.uniqueSolved')}
              value={formatNumber(detail.uniqueSolvedCount)}
              accentColor={theme.colors.verdictAc}
            />
            <StatTile
              label={t('analytics.totalAttempts')}
              value={formatNumber(detail.submissionsCount)}
            />
            <StatTile
              label={t('train.sessions')}
              value={formatNumber(detail.practiceSessions.length)}
              accentColor={theme.colors.brandPrimary}
            />
          </View>

          {detail.problemsWorked.length === 0 && detail.practiceSessions.length === 0 ? (
            <Text style={[styles.emptyText, { color: theme.colors.textMuted }, rtlText]}>
              {t('charts.dayNoActivity')}
            </Text>
          ) : null}

          {detail.problemsWorked.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }, rtlText]}>
                {t('charts.dayProblemsWorked')}
              </Text>
              {detail.problemsWorked.map((p) => (
                <Pressable
                  key={p.problemKey}
                  accessibilityRole="button"
                  onPress={() => void Linking.openURL(p.url)}
                  style={({ pressed }) => [
                    styles.itemRow,
                    rtlRow,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  {p.solved ? (
                    <CheckCircle2 size={17} color={theme.colors.verdictAc} />
                  ) : (
                    <XCircle size={17} color={theme.colors.verdictWa} />
                  )}
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
                      {`\u2066${p.problemKey} · ${p.problemName}\u2069`}
                    </Text>
                    <Text style={[styles.metaLine, { color: theme.colors.textMuted }, rtlText]}>
                      {t('charts.attemptsShort', { n: p.attempts })} ·{' '}
                      {p.verdicts.map((v) => localizeVerdict(v, locale)).join(', ')}
                    </Text>
                  </View>
                  <View style={[rtlRow, { alignItems: 'center', gap: 6 }]}>
                    {p.problemRating ? <PillBadge label={String(p.problemRating)} tone="neutral" /> : null}
                    <ExternalLink size={14} color={theme.colors.brandPrimary} />
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}

          {detail.practiceSessions.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }, rtlText]}>
                {t('charts.dayPracticeSessions')}
              </Text>
              {detail.practiceSessions.map((s) => (
                <View
                  key={s.id}
                  style={[
                    styles.itemRow,
                    rtlRow,
                    { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
                  ]}
                >
                  <Clock size={16} color={theme.colors.brandPrimary} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.rowTitle, { color: theme.colors.textPrimary }, rtlText]}>
                      {s.title}
                    </Text>
                    <Text style={[styles.metaLine, { color: theme.colors.textMuted }, rtlText]}>
                      {Math.round(s.durationSec / 60)}m · {s.solvedCount}/{s.totalQueued} ·{' '}
                      {localizeSessionStatus(s.status, locale)}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </DetailSheet>
  );
}

const styles = StyleSheet.create({
  tileRow: { gap: SPACING.sm },
  emptyText: { ...TYPOGRAPHY.caption, textAlign: 'center', paddingVertical: SPACING.md },
  section: { gap: SPACING.xs + 2 },
  sectionTitle: { ...TYPOGRAPHY.caption, fontWeight: '700' },
  itemRow: {
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  rowTitle: { ...TYPOGRAPHY.bodyStrong },
  metaLine: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
});
