import React, { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useTheme } from '../providers/ThemeProvider';

export function ArchitecturalPattern({ variant = 'hero' }: { variant?: 'hero' | 'splash' }) {
  const { theme } = useTheme();
  const gradient = `spectrum-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const opacity = variant === 'splash' ? 0.12 : 0.10;
  return (
    <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 400 310" preserveAspectRatio="xMaxYMin slice">
        <Defs>
          <LinearGradient id={gradient} x1="0" y1="1" x2="1" y2="0">
            <Stop offset="0" stopColor={theme.colors.brandPrimary} stopOpacity={0} />
            <Stop offset="1" stopColor={theme.colors.brandSecondary} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Path fill={`url(#${gradient})`} fillOpacity={opacity}
          d="M420 -14C319 21 339 129 239 193C279 131 232 69 420 -14Z" />
        <Path fill={`url(#${gradient})`} fillOpacity={opacity}
          d="M418 40C364 58 394 195 198 273C343 155 316 115 418 40Z" />
      </Svg>
    </View>
  );
}
