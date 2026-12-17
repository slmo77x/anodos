import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../providers/ThemeProvider';
import { useI18n } from '../providers/I18nProvider';

export type AnodosLogoVariant = 'icon' | 'monogram' | 'primary' | 'splash' | 'monochrome';
export type AnodosLogoTone = 'auto' | 'dark' | 'light' | 'mono';

const owlAssets = {
  focus: require('../../assets/living-spectrum/focus.png'),
  contest: require('../../assets/living-spectrum/contest.png'),
  mono: require('../../assets/living-spectrum/monochrome.png'),
};
const WORDMARK = require('../../assets/living-spectrum/wordmark.png');

export function AnodosLogo({ size = 40, variant = 'icon', tone = 'auto', subtitle }: {
  size?: number;
  variant?: AnodosLogoVariant;
  tone?: AnodosLogoTone;
  subtitle?: string;
}) {
  const { theme, spectrum } = useTheme();
  const { rtlRow, rtlText, t } = useI18n();
  const mono = variant === 'monochrome' || tone === 'mono';
  const symbol = <Image
    source={owlAssets[mono ? 'mono' : spectrum]}
    accessible={variant !== 'primary' && variant !== 'splash'}
    accessibilityLabel="ANODOS"
    resizeMode="contain"
    style={{ width: size, height: size, tintColor: mono ? theme.colors.textPrimary : undefined }}
  />;

  if (variant === 'primary') {
    return <View style={[styles.primary, rtlRow]}>
      {symbol}
      <View style={styles.label}>
        <Image source={WORDMARK} accessibilityLabel="ANODOS" accessible resizeMode="contain"
          style={[styles.primaryWordmark, { tintColor: theme.colors.textPrimary }]} />
        {subtitle ? <Text style={[TYPOGRAPHY.micro, { color: theme.colors.textMuted }, rtlText]}>{subtitle}</Text> : null}
      </View>
    </View>;
  }
  if (variant === 'splash') {
    return <View style={styles.splash}>
      {symbol}
      <Image source={WORDMARK} accessibilityLabel="ANODOS" accessible resizeMode="contain"
        style={[styles.splashWordmark, { tintColor: theme.colors.textPrimary }]} />
      <Text style={[styles.tagline, { color: theme.colors.brandPrimary }]}>{subtitle ?? t('brand.tagline')}</Text>
    </View>;
  }
  return symbol;
}

const styles = StyleSheet.create({
  primary: { alignItems: 'center', gap: SPACING.sm, flexShrink: 1 },
  label: { flexShrink: 1, gap: SPACING.xxs },
  primaryWordmark: { width: 102, height: 17 },
  splash: { alignItems: 'center', gap: SPACING.md, paddingVertical: SPACING.sm },
  splashWordmark: { width: 158, height: 26 },
  tagline: { ...TYPOGRAPHY.caption, fontWeight: '700', textAlign: 'center' },
});
