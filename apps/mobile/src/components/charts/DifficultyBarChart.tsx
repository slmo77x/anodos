import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { getRankByRating } from '@anodos/shared';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../providers/ThemeProvider';
import { useI18n } from '../../providers/I18nProvider';
import { triggerSelectionHaptic } from '../../lib/haptics';

export function DifficultyBarChart({
  data,
  onSelectBucket,
}: {
  data: Array<{ bucket: number; count: number }>;
  onSelectBucket?: (bucket: number, count: number) => void;
}) {
  const { theme } = useTheme();
  const { t, isRTL, rtlRow, formatNumber } = useI18n();
  const [selected, setSelected] = useState<{ bucket: number; count: number } | null>(null);

  if (data.length === 0) {
    return (
      <Text style={{ color: theme.colors.textMuted, fontSize: 13, paddingVertical: 16, textAlign: 'center' }}>
        {t('analytics.noRatedSolved')}
      </Text>
    );
  }

  const maxCount = Math.max(1, ...data.map((d) => d.count));
  const width = 320;
  const height = 170;
  const padB = 26;
  const padT = 18;
  const chartH = height - padT - padB;
  const gap = 4;
  const barW = Math.max(10, Math.min(28, (width - 16 - gap * (data.length - 1)) / data.length));
  const startX = Math.max(8, (width - (barW * data.length + gap * (data.length - 1))) / 2);

  const handleBarPress = (d: { bucket: number; count: number }) => {
    setSelected(d);
    triggerSelectionHaptic();
    onSelectBucket?.(d.bucket, d.count);
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.topHintRow, rtlRow]}>
        {selected ? (
          <View
            style={[
              styles.badge,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.heroBorder,
              },
            ]}
          >
            <Text style={[styles.badgeText, { color: theme.colors.textPrimary }]}>
              {t('analytics.difficultyTooltip', {
                bucket: formatNumber(selected.bucket),
                count: formatNumber(selected.count),
              })}
            </Text>
          </View>
        ) : (
          <Text style={[styles.hintText, { color: theme.colors.textMuted, textAlign: isRTL ? 'right' : 'left' }]}>
            {t('charts.tapToInspect')}
          </Text>
        )}
      </View>

      <View style={{ direction: 'ltr' }} accessibilityLabel={t('analytics.difficultyDistribution')}>
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
          {data.map((d, idx) => {
            const h = Math.max(5, (d.count / maxCount) * chartH);
            const x = startX + idx * (barW + gap);
            const y = padT + (chartH - h);
            const rank = getRankByRating(d.bucket);
            const fill = theme.mode === 'dark' ? rank.hexDark : rank.hexLight;
            const isSel = selected?.bucket === d.bucket;
            return (
              <React.Fragment key={d.bucket}>
                {/* Full-column invisible touch target so even low-count bars are effortless to tap */}
                <Rect
                  x={x - gap / 2}
                  y={padT}
                  width={barW + gap}
                  height={chartH + padB}
                  fill="transparent"
                  onPress={() => handleBarPress(d)}
                />
                <Rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx={4}
                  fill={fill}
                  stroke={isSel ? theme.colors.textPrimary : 'none'}
                  strokeWidth={isSel ? 1.4 : 0}
                  opacity={selected && !isSel ? 0.48 : 0.95}
                  onPress={() => handleBarPress(d)}
                />
                {d.count > 0 && data.length <= 14 ? (
                  <SvgText
                    x={x + barW / 2}
                    y={y - 4}
                    fill={theme.colors.textSecondary}
                    fontSize="9"
                    textAnchor="middle"
                  >
                    {d.count}
                  </SvgText>
                ) : null}
                {idx % Math.max(1, Math.ceil(data.length / 7)) === 0 ? (
                  <SvgText
                    x={x + barW / 2}
                    y={height - 8}
                    fill={theme.colors.chartAxis}
                    fontSize="9"
                    textAnchor="middle"
                  >
                    {d.bucket}
                  </SvgText>
                ) : null}
              </React.Fragment>
            );
          })}
        </Svg>
      </View>

      {/* Accessible Bucket Chips for keyboard/screen-reader & one-tap drilldown */}
      {onSelectBucket ? (
        <View style={[styles.chipRow, rtlRow]}>
          {data.slice(0, 8).map((d) => {
            const isSel = selected?.bucket === d.bucket;
            return (
              <Pressable
                key={d.bucket}
                testID={`difficulty-bucket-${d.bucket}`}
                accessibilityRole="button"
                accessibilityLabel={t('analytics.difficultyTooltip', { bucket: d.bucket, count: d.count })}
                onPress={() => handleBarPress(d)}
                style={[
                  styles.bucketChip,
                  {
                    backgroundColor: isSel ? theme.colors.accentPrimaryMuted : theme.colors.surfaceSubtle,
                    borderColor: isSel ? theme.colors.brandPrimary : theme.colors.border,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: isSel ? theme.colors.brandPrimary : theme.colors.textSecondary }]}>
                  {d.bucket} ({d.count})
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: SPACING.xs },
  topHintRow: { justifyContent: 'space-between', alignItems: 'center' },
  hintText: { ...TYPOGRAPHY.micro },
  badge: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  badgeText: { ...TYPOGRAPHY.caption, fontVariant: ['tabular-nums'] },
  chipRow: { flexWrap: 'wrap', gap: 6, marginTop: 4 },
  bucketChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 10.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
