import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ShieldCheck, Sparkles } from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { communityLearning, useCommunityConsent } from '../community-learning/local';
import { useI18n } from '../providers/I18nProvider';
import { useTheme } from '../providers/ThemeProvider';
import { ActionButton, ErrorBanner, SurfaceCard } from './UiPrimitives';
import { AnodosLogo } from './AnodosLogo';
import { ArchitecturalPattern } from './ArchitecturalPattern';

export function CommunityLearningCard({ onboarding = false }: { onboarding?: boolean }) {
  const { theme } = useTheme();
  const { t, rtlRow, rtlText } = useI18n();
  const { decision, saving, saveFailed } = useCommunityConsent();
  const loading = decision === 'loading' || saving;
  const choiceSaved = !loading && !saveFailed;
  const heading = onboarding ? 'communityLearning.title' : 'communityLearning.privacyTitle';

  return (
    <SurfaceCard variant={onboarding ? 'hero' : 'default'}>
      {onboarding ? <ArchitecturalPattern /> : null}
      <View testID={onboarding ? 'community-learning-onboarding' : 'community-learning-privacy'} style={styles.content}>
        <View style={[styles.heading, rtlRow]}>
          {onboarding ? <AnodosLogo size={36} /> : <Sparkles size={20} color={theme.colors.brandPrimary} />}
          <Text accessibilityRole="header" style={[
            onboarding ? TYPOGRAPHY.h2 : TYPOGRAPHY.h3,
            styles.title,
            rtlText,
            { color: theme.colors.textPrimary },
          ]}>{t(heading)}</Text>
        </View>
        <Text style={[TYPOGRAPHY.body, rtlText, { color: theme.colors.textSecondary }]}>
          {t('communityLearning.description')}
        </Text>
        <View style={[styles.notice, rtlRow, { backgroundColor: theme.colors.surfaceSubtle }]}>
          <ShieldCheck size={19} color={theme.colors.brandPrimary} />
          <Text style={[TYPOGRAPHY.caption, styles.title, rtlText, { color: theme.colors.textSecondary }]}>
            {t('communityLearning.paused')}
          </Text>
        </View>
        {!onboarding && !loading && (
          <Text accessibilityLiveRegion="polite" style={[TYPOGRAPHY.caption, rtlText, { color: theme.colors.textSecondary }]}>
            {t(`communityLearning.state.${decision}`)}
          </Text>
        )}
        {saveFailed && <ErrorBanner message={t('communityLearning.saveError')} />}
        <View style={styles.actions}>
          <ActionButton
            testID="community-learning-accept"
            label={t('communityLearning.accept')}
            disabled={loading || (choiceSaved && decision === 'accepted')}
            wrapLabel
            onPress={() => { void communityLearning.decide('accepted'); }}
          />
          <ActionButton
            testID="community-learning-decline"
            label={t(!onboarding && decision === 'accepted' ? 'communityLearning.withdraw' : 'communityLearning.decline')}
            variant="ghost"
            disabled={loading || (choiceSaved && decision === 'declined')}
            wrapLabel
            onPress={() => { void communityLearning.decide('declined'); }}
          />
        </View>
        {onboarding && (
          <Text style={[TYPOGRAPHY.caption, rtlText, { color: theme.colors.textSecondary }]}>
            {t('communityLearning.changeLater')}
          </Text>
        )}
      </View>
    </SurfaceCard>
  );
}

const styles = StyleSheet.create({
  content: { gap: SPACING.md },
  heading: { alignItems: 'center', gap: SPACING.sm },
  title: { flex: 1 },
  notice: { alignItems: 'flex-start', gap: SPACING.sm, borderRadius: RADII.md, padding: SPACING.md },
  actions: { gap: SPACING.sm },
});
