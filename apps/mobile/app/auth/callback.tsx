import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SPACING } from '@anodos/design-tokens';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';
import { useAuth } from '../../src/providers/AuthProvider';
import { AnodosLogo } from '../../src/components/AnodosLogo';
import { ActionButton, ErrorBanner } from '../../src/components/UiPrimitives';

export default function OidcCallbackScreen() {
  const { theme } = useTheme();
  const { t } = useI18n();
  const { completeOidcCallback } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ ticket?: string; state?: string }>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ticket = typeof params.ticket === 'string' ? params.ticket : null;
    const state = typeof params.state === 'string' ? params.state : null;
    if (!ticket || !state) {
      setError(t('auth.missingParams'));
      return;
    }
    completeOidcCallback(ticket, state)
      .then(() => router.replace('/(tabs)'))
      .catch((err) => setError(err instanceof Error ? err.message : t('auth.authFailed')));
  }, [params.ticket, params.state, completeOidcCallback, router, t]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <View style={styles.box}>
        <AnodosLogo size={64} variant="icon" />
        {error ? (
          <>
            <ErrorBanner message={error} />
            <ActionButton
              label={t('auth.returnToOnboarding')}
              onPress={() => router.replace('/onboarding')}
              variant="primary"
            />
          </>
        ) : (
          <>
            <ActivityIndicator size="large" color={theme.colors.accentAzure} />
            <Text style={{ color: theme.colors.textSecondary, textAlign: 'center' }}>
              {t('auth.verifying')}
            </Text>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: SPACING.xxl },
  box: { width: '100%', maxWidth: 360, alignItems: 'center', gap: SPACING.lg },
});
