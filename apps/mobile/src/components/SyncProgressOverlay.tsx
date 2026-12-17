import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import type { SyncProgressEvent } from '@anodos/local-core';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../providers/ThemeProvider';
import { useI18n } from '../providers/I18nProvider';

const PHASE_ORDER: Array<SyncProgressEvent['phase']> = [
  'profile',
  'rating',
  'submissions',
  'rebuilding',
  'done',
];

/**
 * Staged First-Sync Telemetry Progress Card.
 * Communicates live Codeforces ingestion phases clearly so the user never feels the app froze.
 */
export function SyncProgressCard({
  handle,
  progress,
}: {
  handle: string;
  progress: SyncProgressEvent | null;
}) {
  const { theme } = useTheme();
  const { t, rtlRow, rtlText, formatNumber } = useI18n();

  const currentPhase = progress?.phase ?? 'profile';
  const currentIdx = Math.max(0, PHASE_ORDER.indexOf(currentPhase === 'catalog' ? 'rebuilding' : currentPhase));
  const pct = Math.min(100, Math.round(((currentIdx + 0.6) / PHASE_ORDER.length) * 100));

  return (
    <View
      testID="sync-progress-card"
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.heroSurface,
          borderColor: theme.colors.heroBorder,
        },
      ]}
    >
      <View style={[styles.headRow, rtlRow]}>
        <ActivityIndicator size="small" color={theme.colors.accentGold} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.title, { color: theme.colors.textPrimary }, rtlText]}>
            {t('sync.title')} · ⁦{handle}⁩
          </Text>
          <Text style={[styles.sub, { color: theme.colors.textSecondary }, rtlText]}>
            {t('sync.subtitle')}
          </Text>
        </View>
      </View>

      <View style={[styles.track, { backgroundColor: theme.colors.surfaceSubtle }]}>
        <View
          style={[
            styles.fill,
            {
              width: `${pct}%`,
              backgroundColor: theme.colors.accentAzure,
            },
          ]}
        />
      </View>

      {progress && progress.syncedSubmissions > 0 ? (
        <Text style={[styles.counter, { color: theme.colors.accentGold }, rtlText]}>
          {t('sync.syncedSoFar', { n: formatNumber(progress.syncedSubmissions) })}
        </Text>
      ) : (
        <Text style={[styles.note, { color: theme.colors.textMuted }, rtlText]}>
          {t('sync.rateLimitNote')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  headRow: {
    alignItems: 'center',
    gap: SPACING.md,
  },
  title: {
    ...TYPOGRAPHY.bodyStrong,
  },
  sub: {
    ...TYPOGRAPHY.micro,
  },
  track: {
    height: 6,
    borderRadius: RADII.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: RADII.pill,
  },
  stepList: {
    gap: 8,
  },
  stepRow: {
    alignItems: 'center',
    gap: SPACING.sm,
  },
  stepText: {
    ...TYPOGRAPHY.caption,
    flex: 1,
  },
  counter: {
    ...TYPOGRAPHY.micro,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  note: {
    ...TYPOGRAPHY.micro,
  },
});
