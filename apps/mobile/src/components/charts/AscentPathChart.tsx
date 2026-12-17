import React, { useId, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import type { AscentMilestoneNode, AscentPathVisualization } from '@anodos/analytics';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../../providers/ThemeProvider';
import { useI18n } from '../../providers/I18nProvider';
import { triggerSelectionHaptic } from '../../lib/haptics';

/**
 * ANODOS v3.0 Signature Visualization — The Ascent Path.
 * Flat stepped lattice ridge-line with interactive milestone inspection,
 * reached vs current summit badges, and next-stage elevation progress.
 */
export function AscentPathChart({ ascent }: { ascent: AscentPathVisualization }) {
  const { theme } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, formatNumber } = useI18n();
  const uid = `ap${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [selectedNode, setSelectedNode] = useState<AscentMilestoneNode | null>(
    ascent.nodes[ascent.nodes.length - 1] ?? null,
  );

  const nodes = ascent.nodes;
  const width = 320;
  const height = 160;
  const padX = 24;
  const padY = 24;
  const chartW = width - padX * 2;
  const chartH = height - padY * 2;

  const points =
    nodes.length > 0
      ? nodes.map((n, i) => ({
          node: n,
          x: nodes.length === 1 ? width / 2 : padX + (i / (nodes.length - 1)) * chartW,
          y: padY + chartH - (n.elevation / 100) * chartH,
        }))
      : [
          {
            node: {
              id: 'base',
              date: '',
              label: t('analytics.baseCampLabel'),
              labelAr: t('analytics.baseCampLabel'),
              detail: t('analytics.baseCampDetail'),
              detailAr: t('analytics.baseCampDetail'),
              category: 'start' as const,
              elevation: 10,
              rawValue: 0,
            },
            x: padX,
            y: padY + chartH - 12,
          },
        ];

  let ridgePath = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const midX = (prev.x + curr.x) / 2;
    ridgePath += ` L ${midX.toFixed(1)} ${prev.y.toFixed(1)} L ${midX.toFixed(1)} ${curr.y.toFixed(1)} L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const lastPt = points[points.length - 1]!;
  const fillPath = `${ridgePath} L ${lastPt.x.toFixed(1)} ${(padY + chartH).toFixed(1)} L ${points[0]!.x.toFixed(1)} ${(padY + chartH).toFixed(1)} Z`;

  const getNodeLabel = (n: AscentMilestoneNode) => (locale === 'ar' && n.labelAr ? n.labelAr : n.label);
  const getNodeDetail = (n: AscentMilestoneNode) => (locale === 'ar' && n.detailAr ? n.detailAr : n.detail);

  const nextMilestoneTarget = Math.min(100, Math.ceil((ascent.currentAltitude + 1) / 25) * 25);
  const nextMilestonePct = Math.min(100, Math.round((ascent.currentAltitude / Math.max(1, nextMilestoneTarget)) * 100));

  const selectNode = (n: AscentMilestoneNode) => {
    setSelectedNode(n);
    triggerSelectionHaptic();
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.altitudeRow, rtlRow]}>
        <View style={{ alignItems: isRTL ? 'flex-end' : 'flex-start' }}>
          <Text
            style={[
              styles.altLabel,
              { color: theme.colors.textMuted, letterSpacing: isRTL ? 0 : 0.8 },
            ]}
          >
            {t('analytics.currentElevation')}
          </Text>
          <Text style={[styles.altValue, { color: theme.colors.brandPrimary }]}>
            {t('analytics.elevationUnit', { n: formatNumber(ascent.currentAltitude) })}
          </Text>
        </View>
        <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
          <Text
            style={[
              styles.altLabel,
              { color: theme.colors.textMuted, letterSpacing: isRTL ? 0 : 0.8 },
            ]}
          >
            {t('analytics.peakSummit')}
          </Text>
          <Text style={[styles.altValue, { color: theme.colors.brandSecondary }]}>
            {t('analytics.elevationUnit', { n: formatNumber(ascent.peakAltitude) })}
          </Text>
        </View>
      </View>

      <View style={{ direction: 'ltr' }} accessibilityLabel={t('analytics.ascentPath')}>
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
          <Defs>
            <LinearGradient id={`${uid}_fill`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={theme.colors.brandPrimary} stopOpacity="0.22" />
              <Stop offset="100%" stopColor={theme.colors.brandPrimary} stopOpacity="0.01" />
            </LinearGradient>
          </Defs>

          {[25, 50, 75, 100].map((alt) => {
            const y = padY + chartH - (alt / 100) * chartH;
            return (
              <Line
                key={alt}
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke={theme.colors.chartGrid}
                strokeDasharray="4 6"
                strokeWidth="1"
              />
            );
          })}

          {points.length > 1 ? <Path d={fillPath} fill={`url(#${uid}_fill)`} /> : null}
          <Path
            d={ridgePath}
            fill="none"
            stroke={theme.colors.brandPrimary}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />

          {points.map((pt) => {
            const isPeak = pt.node.category === 'peak';
            const isSel = selectedNode?.id === pt.node.id;
            const nodeFill = isPeak
              ? theme.colors.brandSecondary
              : pt.node.category === 'streak'
                ? theme.colors.accentCyan
                : theme.colors.brandPrimary;
            return (
              <React.Fragment key={pt.node.id}>
                {isSel ? (
                  <Circle
                    cx={pt.x}
                    cy={pt.y}
                    r={9.5}
                    fill={nodeFill}
                    fillOpacity="0.22"
                    onPress={() => selectNode(pt.node)}
                  />
                ) : null}
                <Circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSel ? 5.6 : isPeak ? 5 : 4}
                  fill={nodeFill}
                  stroke={theme.colors.surface}
                  strokeWidth="1.6"
                  onPress={() => selectNode(pt.node)}
                />
              </React.Fragment>
            );
          })}
        </Svg>
      </View>

      {/* Interactive Milestone Selector */}
      <View style={[styles.nodePills, rtlRow]}>
        {nodes.slice(-6).map((n) => {
          const active = selectedNode?.id === n.id;
          return (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              onPress={() => selectNode(n)}
              style={[
                styles.nodePill,
                {
                  backgroundColor: active ? theme.colors.goldSurface : theme.colors.surfaceSubtle,
                  borderColor: active ? theme.colors.brandSecondary : theme.colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.nodePillText,
                  { color: active ? theme.colors.brandSecondary : theme.colors.textSecondary },
                ]}
              >
                {getNodeLabel(n)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {selectedNode ? (
        <View style={[styles.detailBox, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}>
          <View style={[styles.detailHeadRow, rtlRow]}>
            <Text style={[styles.detailTitle, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
              {getNodeLabel(selectedNode)} {selectedNode.date ? `· ${selectedNode.date}` : ''}
            </Text>
            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor:
                    selectedNode.category === 'peak'
                      ? theme.colors.goldSurface
                      : theme.colors.accentPrimaryMuted,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: '700',
                  color:
                    selectedNode.category === 'peak'
                      ? theme.colors.brandSecondary
                      : theme.colors.brandPrimary,
                }}
              >
                {selectedNode.category === 'peak'
                  ? t('charts.milestoneStatusCurrent')
                  : t('charts.milestoneStatusReached')}
              </Text>
            </View>
          </View>
          <Text style={[styles.detailDesc, { color: theme.colors.textSecondary }, rtlText]}>
            {getNodeDetail(selectedNode)}
          </Text>
          <View style={styles.nextStageBlock}>
            <View style={[styles.detailHeadRow, rtlRow]}>
              <Text style={[styles.nextStageLabel, { color: theme.colors.textMuted }]}>
                {t('charts.milestoneNextStage')} ({t('analytics.elevationUnit', { n: nextMilestoneTarget })})
              </Text>
              <Text style={[styles.nextStagePct, { color: theme.colors.brandPrimary }]}>
                {nextMilestonePct}%
              </Text>
            </View>
            <View style={[styles.progressTrack, { backgroundColor: theme.colors.surfaceSubtle }]}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.max(4, nextMilestonePct)}%`, backgroundColor: theme.colors.brandPrimary },
                ]}
              />
            </View>
            <Text style={[styles.nextStageReq, { color: theme.colors.textMuted }, rtlText]}>
              {t('charts.milestoneNextReq')}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: SPACING.sm },
  altitudeRow: { justifyContent: 'space-between', alignItems: 'center' },
  altLabel: { ...TYPOGRAPHY.micro },
  altValue: { ...TYPOGRAPHY.metricMd, fontVariant: ['tabular-nums'] },
  nodePills: { flexWrap: 'wrap', gap: 6 },
  nodePill: {
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  nodePillText: { fontSize: 11, fontWeight: '600' },
  detailBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 6,
  },
  detailHeadRow: { justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  detailTitle: { ...TYPOGRAPHY.caption, fontWeight: '700' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADII.pill },
  detailDesc: { ...TYPOGRAPHY.micro },
  nextStageBlock: { marginTop: 4, gap: 4 },
  nextStageLabel: { fontSize: 10.5, fontWeight: '600' },
  nextStagePct: { fontSize: 10.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressTrack: { height: 5, borderRadius: RADII.pill, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: RADII.pill },
  nextStageReq: { fontSize: 10.5, lineHeight: 15 },
});
