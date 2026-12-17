import React, { useEffect, useRef } from 'react';
import { Animated, type ViewStyle } from 'react-native';
import { MOTION } from '@anodos/design-tokens';
import { useTheme } from '../providers/ThemeProvider';

/**
 * ANODOS Ascent Motion Wrapper.
 * Applies a restrained upward geometric entrance (8px -> 0px) and automatically collapses
 * to instantaneous display when OS Reduced Motion is enabled.
 */
export function AscentReveal({
  children,
  delay = 0,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  style?: ViewStyle;
}) {
  const { reducedMotion } = useTheme();
  const opacity = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reducedMotion ? 0 : 8)).current;

  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: MOTION.durationNormal,
        delay,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: MOTION.durationNormal,
        delay,
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [delay, opacity, reducedMotion, translateY]);

  return (
    <Animated.View style={[{ opacity, transform: [{ translateY }] }, style]}>
      {children}
    </Animated.View>
  );
}
