import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { MOTION, RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../providers/ThemeProvider';
import { useI18n } from '../providers/I18nProvider';
import { AnodosLogo } from './AnodosLogo';
import { ArchitecturalPattern } from './ArchitecturalPattern';
import { ActionButton } from './UiPrimitives';

void SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * ANODOS Flagship Brand Launch & Splash Handoff Veil.
 * Coordinates native splash hide with local SQLite & preference hydration, then performs
 * a refined upward geometric dissolve (instantaneous when OS Reduced Motion is enabled).
 */
export function BrandSplashGate({
  ready,
  failure,
  retry,
  children,
}: {
  ready: boolean;
  failure: 'failed' | 'slow' | null;
  retry: () => void;
  children: React.ReactNode;
}) {
  const { theme, reducedMotion } = useTheme();
  const { t } = useI18n();
  const [veilVisible, setVeilVisible] = useState(!ready);
  const veilOpacity = useRef(new Animated.Value(ready ? 0 : 1)).current;
  const emblemScale = useRef(new Animated.Value(1)).current;
  const barScale = useRef(new Animated.Value(ready ? 1 : 0.35)).current;
  const nativeHidden = useRef(false);

  useEffect(() => {
    if (!reducedMotion && !ready && !failure) {
      const animation = Animated.timing(barScale, {
        toValue: 0.78,
        duration: 240,
        useNativeDriver: true,
      });
      animation.start();
      return () => animation.stop();
    }
  }, [barScale, failure, ready, reducedMotion]);

  useEffect(() => {
    if (!ready) return;
    if (reducedMotion) {
      setVeilVisible(false);
      return;
    }
    const animation = Animated.timing(veilOpacity, {
      toValue: 0,
      duration: 150,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) setVeilVisible(false);
    });
    const timer = setTimeout(() => setVeilVisible(false), 350);
    return () => { clearTimeout(timer); animation.stop(); };
  }, [ready, reducedMotion, veilOpacity]);

  return (
    <View style={styles.root} onLayout={() => {
      if (nativeHidden.current) return;
      nativeHidden.current = true;
      void SplashScreen.hideAsync().catch(() => { nativeHidden.current = false; });
    }}>
      <View style={styles.root} accessibilityElementsHidden={!ready}
        importantForAccessibility={ready ? 'auto' : 'no-hide-descendants'}>{children}</View>
      {veilVisible ? (
        <Animated.View
          pointerEvents={ready ? 'none' : 'auto'}
          style={[
            styles.overlay,
            { backgroundColor: theme.colors.canvas, opacity: veilOpacity },
          ]}
        >
          <ArchitecturalPattern variant="splash" />
          <Animated.View style={[styles.center, { transform: [{ scale: emblemScale }] }]}>
            <AnodosLogo variant="splash" size={88} />
            {failure ? <>
              <Text accessibilityRole="header" style={[TYPOGRAPHY.h2, { color: theme.colors.textPrimary, textAlign: 'center' }]}>
                {t(failure === 'slow' ? 'splash.slowDatabase' : 'splash.failedDatabase')}
              </Text>
              <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.colors.textSecondary }]}>
                {t('splash.retryHint')}
              </Text>
              <ActionButton label={t('splash.retry')} onPress={retry} />
            </> : <>
              <View style={[styles.track, { backgroundColor: theme.colors.surfaceSubtle }]}>
                <Animated.View style={[styles.fill, {
                  backgroundColor: theme.colors.brandPrimary, width: '100%', transform: [{ scaleX: barScale }],
                }]} />
              </View>
              <Text style={[styles.status, { color: theme.colors.textMuted }]}>
                {ready ? t('splash.ready') : t('splash.hydratingDb')}
              </Text>
            </>}
          </Animated.View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 99,
  },
  center: {
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.xxl,
  },
  track: {
    width: 168,
    height: 4,
    borderRadius: RADII.pill,
    overflow: 'hidden',
    marginTop: SPACING.sm,
  },
  fill: {
    height: '100%',
    borderRadius: RADII.pill,
  },
  status: {
    ...TYPOGRAPHY.micro,
    textAlign: 'center',
  },
});
