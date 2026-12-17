import React, { useId, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { ArrowUpRight } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../providers/ThemeProvider';
import { useI18n } from '../../providers/I18nProvider';
import { decimateSeries } from '../../lib/chart-decimation';
import { triggerSelectionHaptic } from '../../lib/haptics';

export interface RatingChartPoint {
  contestId: number;
  contestName: string;
  rank: number;
  ratingUpdateTimeSeconds: number;
  oldRating: number;
  newRating: number;
  delta: number;
  isPeak: boolean;
}

type ZoomWindow = 'all' | '25' | '12';

export function RatingChart({
  data,
  height = 195,
  onOpenContest,
}: {
  data: RatingChartPoint[];
  height?: number;
  onOpenContest?: (contestId: number) => void;
}) {
  const { theme } = useTheme();
  const { t, rtlRow, rtlText, formatNumber, formatDate } = useI18n();
  const uid = `rc${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [zoom, setZoom] = useState<ZoomWindow>('all');
  const [selectedContestId, setSelectedContestId] = useState<number | null>(null);

  const windowed = useMemo(() => {
    if (zoom === '12' && data.length > 12) return data.slice(-12);
    if (zoom === '25' && data.length > 25) return data.slice(-25);
    return data;
  }, [data, zoom]);

  // Peak-preserving LTTB decimation keeps SVG node count bounded even with 1,000+ contests
  const sampled = useMemo(
    () =>
      decimateSeries(
        windowed,
        48,
        (d, i) => d.ratingUpdateTimeSeconds || i,
        (d) => d.newRating,
        (d) => d.isPeak || d.contestId === selectedContestId,
      ),
    [windowed, selectedContestId],
  );

  if (data.length === 0) {
    return (
      <View style={[styles.empty, { height }]}>
        <Text style={{ color: theme.colors.textMuted, fontSize: 13, textAlign: 'center' }}>
          {t('analytics.noContestsInRange')}
        </Text>
      </View>
    );
  }

  const width = 320;
  const padL = 38;
  const padR = 14;
  const padT = 18;
  const padB = 24;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const values = sampled.map((s) => s.item.newRating);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const minVal = Math.max(0, Math.floor((rawMin - 100) / 100) * 100);
  const maxVal = Math.ceil((rawMax + 100) / 100) * 100;
  const span = Math.max(200, maxVal - minVal);

  const coords = sampled.map((s, i) => {
    const x = sampled.length === 1 ? padL + chartW / 2 : padL + (i / (sampled.length - 1)) * chartW;
    const y = padT + chartH - ((s.item.newRating - minVal) / span) * chartH;
    return { x, y, item: s.item };
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`;

  const gridTicks = [minVal, Math.round(minVal + span / 2), maxVal];
  const activeCoord =
    (selectedContestId !== null ? coords.find((c) => c.item.contestId === selectedContestId) : null) ??
    coords[coords.length - 1]!;

  const selectPoint = (contestId: number) => {
    setSelectedContestId(contestId);
    triggerSelectionHaptic();
  };

  return (
    <View style={styles.container}>
      {/* Interactive Selected Contest Inspection Card */}
      <View
        testID="rating-chart-tooltip"
        style={[
          styles.tooltip,
          { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
        ]}
      >
        <View style={[styles.tooltipHeader, rtlRow]}>
          <View style={[styles.tooltipTop, rtlRow]}>
            <Text style={[styles.tooltipRating, { color: theme.colors.textPrimary }]}>
              {formatNumber(activeCoord.item.newRating)}
            </Text>
            <Text
              style={[
                styles.tooltipDelta,
                { color: activeCoord.item.delta >= 0 ? theme.colors.success : theme.colors.danger },
              ]}
            >
              {`\u2066${activeCoord.item.delta >= 0 ? `+${activeCoord.item.delta}` : activeCoord.item.delta}\u2069`}
            </Text>
            <Text style={[styles.tooltipRank, { color: theme.colors.textMuted }]}>
              {`\u2066${activeCoord.item.oldRating} → ${activeCoord.item.newRating}\u2069`}
            </Text>
          </View>
          {onOpenContest ? (
            <Pressable
              testID="rating-chart-open-contest"
              accessibilityRole="button"
              accessibilityLabel={t('charts.openContestDetails')}
              onPress={() => {
                triggerSelectionHaptic();
                onOpenContest(activeCoord.item.contestId);
              }}
              style={({ pressed }) => [
                styles.openBtn,
                rtlRow,
                {
                  backgroundColor: theme.colors.accentPrimaryMuted,
                  borderColor: theme.colors.heroBorder,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <Text style={[styles.openBtnText, { color: theme.colors.brandPrimary }]}>
                {t('charts.openContestDetails')}
              </Text>
              <ArrowUpRight size={12} color={theme.colors.brandPrimary} />
            </Pressable>
          ) : null}
        </View>
        <Text style={[styles.tooltipContest, { color: theme.colors.textSecondary }, rtlText]} numberOfLines={1}>
          {activeCoord.item.contestName}
        </Text>
        <Text style={[styles.tooltipMeta, { color: theme.colors.textMuted }, rtlText]}>
          {t('analytics.rankLabel', { rank: formatNumber(activeCoord.item.rank) })} ·{' '}
          {formatDate(activeCoord.item.ratingUpdateTimeSeconds)}
        </Text>
      </View>

      {/* Zoom Window Controls for Multi-Contest Histories */}
      {data.length > 12 ? (
        <View style={[styles.zoomRow, rtlRow]}>
          {(['all', '25', '12'] as ZoomWindow[])
            .filter((z) => z === 'all' || (z === '25' ? data.length > 25 : data.length > 12))
            .map((z) => {
              const active = zoom === z;
              const label =
                z === 'all'
                  ? t('charts.zoomAll')
                  : z === '25'
                    ? t('charts.zoomRecent25')
                    : t('charts.zoomRecent12');
              return (
                <Pressable
                  key={z}
                  onPress={() => {
                    setZoom(z);
                    triggerSelectionHaptic();
                  }}
                  style={[
                    styles.zoomChip,
                    {
                      backgroundColor: active ? theme.colors.accentPrimaryMuted : theme.colors.surfaceSubtle,
                      borderColor: active ? theme.colors.brandPrimary : theme.colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: '700',
                      color: active ? theme.colors.brandPrimary : theme.colors.textSecondary,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
        </View>
      ) : null}

      {/* Strictly LTR Chronological SVG Plot */}
      <View style={{ direction: 'ltr' }} accessibilityLabel={t('home.ratingEvolution')}>
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
          <Defs>
            <LinearGradient id={`${uid}_area`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={theme.colors.chartLine} stopOpacity="0.24" />
              <Stop offset="100%" stopColor={theme.colors.chartLine} stopOpacity="0.01" />
            </LinearGradient>
          </Defs>

          {gridTicks.map((tick) => {
            const y = padT + chartH - ((tick - minVal) / span) * chartH;
            return (
              <React.Fragment key={tick}>
                <Line x1={padL} y1={y} x2={width - padR} y2={y} stroke={theme.colors.chartGrid} strokeWidth="1" />
                <SvgText x={padL - 6} y={y + 4} fill={theme.colors.chartAxis} fontSize="9" textAnchor="end">
                  {tick}
                </SvgText>
              </React.Fragment>
            );
          })}

          {coords.length > 1 ? <Path d={areaPath} fill={`url(#${uid}_area)`} /> : null}
          <Path d={linePath} fill="none" stroke={theme.colors.chartLine} strokeWidth="2.4" strokeLinejoin="round" />

          {/* Active Vertical Crosshair */}
          <Line
            x1={activeCoord.x}
            y1={padT}
            x2={activeCoord.x}
            y2={padT + chartH}
            stroke={theme.colors.brandSecondary}
            strokeDasharray="3 4"
            strokeOpacity="0.7"
            strokeWidth="1.2"
          />

          {coords.map((pt) => {
            const isSelected = activeCoord.item.contestId === pt.item.contestId;
            const fill = pt.item.isPeak ? theme.colors.brandSecondary : theme.colors.chartLine;
            const hitW = Math.max(12, chartW / Math.max(1, coords.length));
            return (
              <React.Fragment key={pt.item.contestId}>
                {/* Generous invisible vertical touch column for smooth scrubbing/tapping */}
                <Rect
                  x={pt.x - hitW / 2}
                  y={padT}
                  width={hitW}
                  height={chartH}
                  fill="transparent"
                  onPress={() => selectPoint(pt.item.contestId)}
                />
                {isSelected ? (
                  <Circle
                    cx={pt.x}
                    cy={pt.y}
                    r={8.5}
                    fill={fill}
                    fillOpacity="0.22"
                    onPress={() => selectPoint(pt.item.contestId)}
                  />
                ) : null}
                <Circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSelected ? 5.2 : pt.item.isPeak ? 4.2 : 2.8}
                  fill={fill}
                  stroke={theme.colors.surface}
                  strokeWidth="1.5"
                  onPress={() => selectPoint(pt.item.contestId)}
                />
              </React.Fragment>
            );
          })}
        </Svg>
      </View>

      {sampled.length < windowed.length ? (
        <Text style={[styles.decimatedNote, { color: theme.colors.textMuted }, rtlText]}>
          {t('charts.decimatedNote', { shown: formatNumber(sampled.length), total: formatNumber(windowed.length) })}
        </Text>
      ) : null}

      {/* Accessible Quick Point Selector Pills */}
      {windowed.length > 1 ? (
        <View style={[styles.selectorRow, rtlRow]}>
          {windowed.slice(-6).map((item) => {
            const isSel = activeCoord.item.contestId === item.contestId;
            return (
              <Pressable
                key={item.contestId}
                accessibilityRole="button"
                accessibilityLabel={`${item.contestName}, ${item.newRating}`}
                onPress={() => selectPoint(item.contestId)}
                style={[
                  styles.dotPill,
                  {
                    backgroundColor: isSel ? theme.colors.accentPrimaryMuted : theme.colors.surfaceSubtle,
                    borderColor: isSel ? theme.colors.brandPrimary : theme.colors.border,
                  },
                ]}
              >
                <Text style={[styles.dotText, { color: isSel ? theme.colors.brandPrimary : theme.colors.textSecondary }]}>
                  {item.newRating}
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
  container: { gap: SPACING.sm },
  empty: { alignItems: 'center', justifyContent: 'center' },
  tooltip: {
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    gap: 3,
  },
  tooltipHeader: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm, flexWrap: 'wrap' },
  tooltipTop: { alignItems: 'baseline', gap: SPACING.sm, flexWrap: 'wrap' },
  tooltipRating: { ...TYPOGRAPHY.metricMd, fontVariant: ['tabular-nums'] },
  tooltipDelta: { ...TYPOGRAPHY.caption, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tooltipRank: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  tooltipContest: { ...TYPOGRAPHY.caption, fontWeight: '600' },
  tooltipMeta: { ...TYPOGRAPHY.micro, fontVariant: ['tabular-nums'] },
  openBtn: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  openBtnText: { fontSize: 11, fontWeight: '700' },
  zoomRow: { gap: 6 },
  zoomChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  decimatedNote: { fontSize: 10.5 },
  selectorRow: { flexWrap: 'wrap', gap: 6 },
  dotPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  dotText: { fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
