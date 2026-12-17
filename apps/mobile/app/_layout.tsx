import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from '../src/providers/ThemeProvider';
import { I18nProvider, useI18n } from '../src/providers/I18nProvider';
import { LocalCoreProvider, useLocalCore } from '../src/providers/LocalCoreProvider';
import { AuthProvider, useAuth } from '../src/providers/AuthProvider';
import { BrandSplashGate } from '../src/components/BrandSplashGate';
import { CoachDeviceServices } from '../src/components/CoachDeviceServices';
import { purgeRetiredLocalData } from '../src/lib/retired-local-data';
import { hydrateQueryCache, subscribeQueryCachePersistence } from '../src/lib/offline-cache';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 120_000,
      gcTime: 1000 * 60 * 60 * 24,
      retry: 1,
      refetchOnWindowFocus: false,
      networkMode: 'always',
    },
    mutations: {
      networkMode: 'always',
    },
  },
});

function RootNavigator() {
  const { theme, spectrum, reducedMotion } = useTheme();
  const { isRTL } = useI18n();
  const { isReady } = useAuth();
  const { startupError, retryStartup } = useLocalCore();
  const priorSpectrum = useRef(spectrum);
  const transition = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    void hydrateQueryCache(queryClient);
    return subscribeQueryCachePersistence(queryClient);
  }, []);

  useEffect(() => {
    void purgeRetiredLocalData().catch(() => {});
  }, []);

  useEffect(() => {
    if (priorSpectrum.current === spectrum) return;
    priorSpectrum.current = spectrum;
    transition.setValue(reducedMotion ? 0 : 0.16);
    if (reducedMotion) return;
    const animation = Animated.timing(transition, { toValue: 0, duration: 170, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [spectrum, reducedMotion, transition]);

  return (
    <BrandSplashGate ready={isReady} failure={startupError} retry={retryStartup}>
      <View testID={`appearance-${spectrum}-${theme.mode}`}
        style={{ flex: 1, backgroundColor: theme.colors.canvas, direction: isRTL ? 'rtl' : 'ltr' }}>
        <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
        <CoachDeviceServices />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { direction: isRTL ? 'rtl' : 'ltr', backgroundColor: theme.colors.canvas },
            animation: reducedMotion ? 'none' : isRTL ? 'slide_from_left' : 'slide_from_right',
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false }} />
          <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
          <Stack.Screen name="calendar" options={{ headerShown: false }} />
          <Stack.Screen name="arena" options={{ headerShown: false }} />
          <Stack.Screen name="contest/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="user/[handle]" options={{ headerShown: false }} />
          <Stack.Screen name="practice/[sessionId]" options={{ headerShown: false }} />
          <Stack.Screen name="squad/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="challenge/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="achievements" options={{ headerShown: false }} />
          <Stack.Screen name="notifications" options={{ headerShown: false }} />
          <Stack.Screen name="about" options={{ headerShown: false }} />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
        </Stack>
        <Animated.View pointerEvents="none" accessible={false}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.canvas, opacity: transition }]} />
      </View>
    </BrandSplashGate>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <LocalCoreProvider>
            <ThemeProvider>
              <I18nProvider>
                <AuthProvider>
                  <RootNavigator />
                </AuthProvider>
              </I18nProvider>
            </ThemeProvider>
          </LocalCoreProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
