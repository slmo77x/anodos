import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { useTheme } from '../../providers/ThemeProvider';

export function SkillConstellation({ topics, onSelect }: {
  topics: readonly { tag: string; uniqueSolved: number }[];
  onSelect: (tag: string) => void;
}) {
  const { theme } = useTheme();
  const nodes = topics.filter((topic) => topic.uniqueSolved > 0).slice(0, 6);
  if (!nodes.length) return null;
  const largest = Math.max(...nodes.map((topic) => topic.uniqueSolved));
  return (
    <View style={styles.chart} accessible={false} testID="skill-constellation">
      <Svg width="100%" height="100%" viewBox="0 0 320 184" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {nodes.map((topic, index) => {
          const angle = (Math.PI * 2 * index) / nodes.length - Math.PI / 2;
          const x = 160 + 102 * Math.cos(angle);
          const y = 92 + 65 * Math.sin(angle);
          const radius = 16 + 8 * Math.sqrt(topic.uniqueSolved / largest);
          const accent = theme.colors.chartSeries[index % theme.colors.chartSeries.length];
          return <React.Fragment key={topic.tag}>
            <Line x1="160" y1="92" x2={x} y2={y} stroke={theme.colors.borderStrong} strokeDasharray="3 5" />
            <Circle cx={x} cy={y} r={radius} fill={theme.colors.surfaceElevated} stroke={accent} strokeWidth="1.4" onPress={() => onSelect(topic.tag)} />
            <SvgText x={x} y={y + 5} fontWeight="700" fontSize="14" textAnchor="middle" fill={theme.colors.textPrimary}
              onPress={() => onSelect(topic.tag)}>{topic.uniqueSolved}</SvgText>
          </React.Fragment>;
        })}
        <Circle cx="160" cy="92" r="7" fill={theme.colors.brandPrimary} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({ chart: { height: 180, width: '100%' } });
