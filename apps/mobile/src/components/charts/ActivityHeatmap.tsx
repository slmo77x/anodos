import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { ChevronRight, ChevronLeft } from 'lucide-react-native';
import type { DailyActivityCell } from '@anodos/analytics';
import { ACCESSIBILITY, RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../providers/ThemeProvider';
import { useI18n } from '../../providers/I18nProvider';
import { triggerSelectionHaptic } from '../../lib/haptics';

export function ActivityHeatmap({
  cells,
  weeksToShow = 26,
  onSelectDay,
}: {
  cells: DailyActivityCell[];
  weeksToShow?: number;
  onSelectDay?: (cell: DailyActivityCell) => void;
}) {
  const { theme } = useTheme();
  const { t, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const visible = useMemo(() => cells.slice(-(weeksToShow * 7)), [cells, weeksToShow]);
  const defaultIndex = useMemo(() => {
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      const cell = visible[i]!;
      if (cell.submissionsCount > 0 || cell.uniqueSolvedCount > 0) return i;
    }
    return visible.length - 1;
  }, [visible]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const matchingIndex = visible.findIndex((cell) => cell.localDate === selectedDate);
  const selectedIndex = matchingIndex >= 0 ? matchingIndex : defaultIndex;
  const selected = visible[selectedIndex];

  const cellSize = 12;
  const gap = 3;
  const cols = Math.ceil(visible.length / 7);
  const svgW = cols * (cellSize + gap) + 6;
  const svgH = 7 * (cellSize + gap) + 6;
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const handleCellPress = (cell: DailyActivityCell) => {
    setSelectedDate(cell.localDate);
    triggerSelectionHaptic();
    onSelectDay?.(cell);
  };

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ direction: 'ltr' }}
        accessibilityLabel={t('analytics.activityHeatmap')}
      >
        <Svg width={svgW} height={svgH}>
          {visible.map((cell, idx) => {
            const col = Math.floor(idx / 7);
            const row = idx % 7;
            const x = 3 + col * (cellSize + gap);
            const y = 3 + row * (cellSize + gap);
            const fill = theme.colors.heatmap[cell.intensityLevel] ?? theme.colors.heatmap[0];
            const isSel = selected?.localDate === cell.localDate;
            return (
              <Rect
                key={cell.localDate}
                x={x}
                y={y}
                width={cellSize}
                height={cellSize}
                rx={3}
                fill={fill}
                stroke={isSel ? theme.colors.brandSecondary : 'none'}
                strokeWidth={isSel ? 1.8 : 0}
                onPress={() => handleCellPress(cell)}
              />
            );
          })}
        </Svg>
      </ScrollView>

      {selected && (
        <View style={[styles.dayControls, rtlRow]}>
          {([-1, 1] as const).map((offset) => {
            const neighbor = visible[selectedIndex + offset];
            const Arrow = (offset === 1) === isRTL ? ChevronLeft : ChevronRight;
            return (
              <Pressable
                key={offset}
                testID={offset === -1 ? 'heatmap-previous-day' : 'heatmap-next-day'}
                accessibilityRole="button"
                accessibilityLabel={t(offset === -1 ? 'calendar.previousDay' : 'calendar.nextDay')}
                accessibilityState={{ disabled: !neighbor }}
                disabled={!neighbor}
                onPress={() => {
                  if (neighbor) setSelectedDate(neighbor.localDate);
                }}
                style={[styles.dayArrow, { borderColor: theme.colors.border, opacity: neighbor ? 1 : 0.4 }]}
              >
                <Arrow color={theme.colors.textPrimary} size={18} />
              </Pressable>
            );
          })}
        </View>
      )}
      <View style={[styles.footer, rtlRow]}>
        {selected ? (
          <Pressable
            testID="heatmap-inspect-day"
            accessibilityRole="button"
            accessibilityLiveRegion="polite"
            onPress={() => {
              triggerSelectionHaptic();
              onSelectDay?.(selected);
            }}
            style={({ pressed }) => [
              styles.daySummaryBtn,
              rtlRow,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            <Text style={[styles.selectedText, { color: theme.colors.textSecondary }, rtlText]} numberOfLines={1}>
              {selected.localDate}:{' '}
              <Text style={{ color: theme.colors.textPrimary, fontWeight: '700' }}>
                {t('common.solvedCount', { n: formatNumber(selected.uniqueSolvedCount) })}
              </Text>
              {selected.submissionsCount > 0
                ? ` · ${t('common.subsCount', { n: formatNumber(selected.submissionsCount) })}`
                : ''}
            </Text>
            {onSelectDay ? <Chevron size={14} color={theme.colors.brandPrimary} /> : null}
          </Pressable>
        ) : null}

        <View style={[styles.legend, rtlRow]}>
          <Text style={[styles.legendTxt, { color: theme.colors.textMuted }]}>{t('calendar.less')}</Text>
          {theme.colors.heatmap.map((hex, i) => (
            <View key={i} style={[styles.legendDot, { backgroundColor: hex }]} />
          ))}
          <Text style={[styles.legendTxt, { color: theme.colors.textMuted }]}>{t('calendar.more')}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: SPACING.sm },
  dayControls: { gap: SPACING.xs },
  dayArrow: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: ACCESSIBILITY.minTouchTarget,
    minHeight: ACCESSIBILITY.minTouchTarget,
    borderRadius: RADII.sm,
    borderWidth: 1,
  },
  footer: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm, flexWrap: 'wrap' },
  daySummaryBtn: {
    flex: 1,
    minWidth: 180,
    minHeight: ACCESSIBILITY.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: 6,
    borderRadius: RADII.sm,
    borderWidth: 1,
  },
  selectedText: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'], flex: 1 },
  legend: { gap: 4, alignItems: 'center' },
  legendTxt: { fontSize: 9.5, fontWeight: '600' },
  legendDot: { width: 9, height: 9, borderRadius: 2.5 },
});
