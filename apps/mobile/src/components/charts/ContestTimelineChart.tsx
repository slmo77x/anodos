import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import type { ContestProblemOutcome, ContestTimelinePoint } from '@anodos/contest-intel';
import { ACCESSIBILITY, RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../providers/ThemeProvider';
import { useI18n } from '../../providers/I18nProvider';
import { triggerSelectionHaptic } from '../../lib/haptics';

/**
 * Interactive Contest Solve & Verdict Timeline Chart.
 * Renders contest progression strictly left-to-right (minutes elapsed) with
 * color-blind-safe shapes per verdict (Circle = AC, Square = WA, Diamond = TLE, Ring = Other).
 * Tapping any marker or problem chip opens the detailed problem telemetry sheet.
 */
export function ContestTimelineChart({
  durationSeconds,
  problems,
  timeline,
  selectedIndex,
  onSelectProblem,
}: {
  durationSeconds: number;
  problems: readonly ContestProblemOutcome[];
  timeline: readonly ContestTimelinePoint[];
  selectedIndex?: string | null;
  onSelectProblem: (problem: ContestProblemOutcome) => void;
}) {
  const { theme } = useTheme();
  const { t, formatNumber, rtlRow, rtlText } = useI18n();

  const timedPoints = timeline.filter((point) =>
    point.relativeTimeSeconds >= 0 && (point.timingKnown ?? point.relativeTimeSeconds > 0));
  const lastSecond = timedPoints.reduce((latest, point) => Math.max(latest, point.relativeTimeSeconds), 0);
  const durationMin = Math.max(1, Math.ceil(Math.max(durationSeconds, lastSecond) / 60));
  const rowProblems = problems.slice(0, 8);
  const indexToRow = new Map<string, number>();
  rowProblems.forEach((p, idx) => indexToRow.set(p.problemIndex, idx));

  const width = 320;
  const padL = 28;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const rowH = 22;
  const chartW = width - padL - padR;
  const chartH = Math.max(66, rowProblems.length * rowH);
  const totalH = padT + chartH + padB;

  const getVerdictColor = (verdict: string) => {
    if (verdict === 'OK') return theme.colors.verdictAc;
    if (verdict === 'WRONG_ANSWER') return theme.colors.verdictWa;
    if (verdict === 'TIME_LIMIT_EXCEEDED') return theme.colors.verdictTle;
    if (verdict === 'MEMORY_LIMIT_EXCEEDED') return theme.colors.verdictMle;
    if (verdict === 'RUNTIME_ERROR') return theme.colors.verdictRe;
    if (verdict === 'COMPILATION_ERROR') return theme.colors.verdictCe;
    return theme.colors.verdictPending;
  };

  const ticks = [...new Set([0, Math.round(durationMin / 2), durationMin])];

  const handleSelect = (idx: string) => {
    const found = problems.find((p) => p.problemIndex === idx);
    if (found) {
      triggerSelectionHaptic();
      onSelectProblem(found);
    }
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.hint, { color: theme.colors.textMuted }, rtlText]}>
        {t('contests.timelineHint')}
      </Text>
      {timedPoints.length < timeline.length && (
        <Text style={[styles.hint, { color: theme.colors.textMuted }, rtlText]}>
          {t('contests.timelineMissingTimes')}
        </Text>
      )}

      <View style={{ direction: 'ltr' }} accessibilityLabel={t('contests.timelineSection')}>
        <Svg width="100%" height={totalH} viewBox={`0 0 ${width} ${totalH}`}>
          {/* Vertical Time Grid Lines */}
          {ticks.map((min) => {
            const x = padL + (min / durationMin) * chartW;
            return (
              <React.Fragment key={min}>
                <Line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={padT + chartH}
                  stroke={theme.colors.chartGrid}
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <SvgText
                  x={x}
                  y={totalH - 6}
                  fill={theme.colors.chartAxis}
                  fontSize="9"
                  textAnchor="middle"
                >
                  {t('contests.timelineMinutes', { n: formatNumber(min) })}
                </SvgText>
              </React.Fragment>
            );
          })}

          {/* Horizontal Problem Tracks */}
          {rowProblems.map((p, rIdx) => {
            const y = padT + rIdx * rowH + rowH / 2;
            const isSel = selectedIndex === p.problemIndex;
            return (
              <React.Fragment key={p.problemKey}>
                <Line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke={isSel ? theme.colors.brandPrimary : theme.colors.chartGrid}
                  strokeWidth={isSel ? 1.5 : 1}
                />
                <SvgText
                  x={padL - 8}
                  y={y + 3.5}
                  fill={isSel ? theme.colors.brandPrimary : theme.colors.textSecondary}
                  fontSize="10"
                  fontWeight="700"
                  textAnchor="end"
                  onPress={() => handleSelect(p.problemIndex)}
                >
                  {p.problemIndex}
                </SvgText>
              </React.Fragment>
            );
          })}

          {/* Submission Verdict Markers (Shape + Color Encoded) */}
          {timedPoints.map((pt, i) => {
            const rIdx = indexToRow.get(pt.problemIndex);
            if (rIdx === undefined) return null;
            const x = padL + (pt.relativeTimeSeconds / 60 / durationMin) * chartW;
            const y = padT + rIdx * rowH + rowH / 2;
            const color = getVerdictColor(pt.verdict);
            const key = `${pt.problemKey}_${pt.creationTimeSeconds}_${i}`;

            if (pt.verdict === 'OK') {
              return (
                <Circle
                  key={key}
                  cx={x}
                  cy={y}
                  r={5.5}
                  fill={color}
                  stroke={theme.colors.surface}
                  strokeWidth="1.5"
                  onPress={() => handleSelect(pt.problemIndex)}
                />
              );
            }
            if (pt.verdict === 'TIME_LIMIT_EXCEEDED') {
              return (
                <Polygon
                  key={key}
                  points={`${x},${y - 5.5} ${x + 5.5},${y} ${x},${y + 5.5} ${x - 5.5},${y}`}
                  fill={color}
                  stroke={theme.colors.surface}
                  strokeWidth="1.2"
                  onPress={() => handleSelect(pt.problemIndex)}
                />
              );
            }
            return (
              <Rect
                key={key}
                x={x - 4.5}
                y={y - 4.5}
                width={9}
                height={9}
                rx={2}
                fill={color}
                stroke={theme.colors.surface}
                strokeWidth="1.2"
                onPress={() => handleSelect(pt.problemIndex)}
              />
            );
          })}
        </Svg>
      </View>

      {/* Compact Legend + Accessible Problem Chips */}
      <View style={[styles.chipRow, rtlRow]}>
        {problems.map((p) => {
          const isSel = selectedIndex === p.problemIndex;
          const dotColor =
            p.status === 'solved'
              ? theme.colors.verdictAc
              : p.status === 'attempted'
                ? theme.colors.verdictWa
                : theme.colors.textMuted;
          const solveMin = p.acceptedRelSec !== null ? Math.round(p.acceptedRelSec / 60) : null;
          return (
            <Pressable
              key={p.problemKey}
              testID={`contest-timeline-chip-${p.problemIndex}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSel }}
              accessibilityLabel={t('contests.problemDetailTitle', { index: p.problemIndex, name: p.problemName })}
              onPress={() => handleSelect(p.problemIndex)}
              style={[
                styles.chip,
                rtlRow,
                {
                  backgroundColor: isSel ? theme.colors.accentPrimaryMuted : theme.colors.surfaceSubtle,
                  borderColor: isSel ? theme.colors.brandPrimary : theme.colors.border,
                },
              ]}
            >
              <View style={[styles.dot, { backgroundColor: dotColor }]} />
              <Text style={[styles.chipText, { color: theme.colors.textPrimary }]}>
                {p.problemIndex}
              </Text>
              {solveMin !== null ? (
                <Text style={[styles.chipSub, { color: theme.colors.textMuted }]}>
                  {t('contests.timelineMinutes', { n: `+${formatNumber(solveMin)}` })}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: SPACING.xs },
  hint: { ...TYPOGRAPHY.micro },
  chipRow: { flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: {
    alignItems: 'center',
    minHeight: ACCESSIBILITY.minTouchTarget,
    minWidth: ACCESSIBILITY.minTouchTarget,
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { fontSize: 11, fontWeight: '700' },
  chipSub: { fontSize: 10, fontVariant: ['tabular-nums'] },
});
