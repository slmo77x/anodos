import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Cloud,
  Cpu,
  Database,
  Globe,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  WifiOff,
} from 'lucide-react-native';
import { ACCESSIBILITY, RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { useTheme } from '../src/providers/ThemeProvider';
import { useI18n } from '../src/providers/I18nProvider';
import { useAuth } from '../src/providers/AuthProvider';
import { useLocalCore } from '../src/providers/LocalCoreProvider';
import { AnodosLogo } from '../src/components/AnodosLogo';
import { ArchitecturalPattern } from '../src/components/ArchitecturalPattern';
import { AscentReveal } from '../src/components/AscentReveal';
import { SyncProgressCard } from '../src/components/SyncProgressOverlay';
import { CommunityLearningCard } from '../src/components/CommunityLearningCard';
import { useCommunityConsent } from '../src/community-learning/local';
import {
  ActionButton,
  ErrorBanner,
  PillBadge,
  SegmentedControl,
  SurfaceCard,
  ToastBanner,
} from '../src/components/UiPrimitives';

const QUICK_HANDLES = ['tourist', 'Benq'];

export default function OnboardingScreen() {
  const { decision, saving } = useCommunityConsent();
  const { theme } = useTheme();
  const { locale, setLocale } = useI18n();

  if (process.env.EXPO_PUBLIC_LOCAL_ONLY === '1' || (!saving && (decision === 'accepted' || decision === 'declined'))) {
    return <AccountOnboarding />;
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]}>
      <ArchitecturalPattern variant="splash" />
      {decision !== 'loading' && (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          <View style={styles.communityStep}>
            <SegmentedControl
              value={locale}
              onChange={setLocale}
              options={[{ key: 'en', label: 'English' }, { key: 'ar', label: 'العربية' }]}
            />
            <AnodosLogo variant="splash" size={52} />
            <CommunityLearningCard onboarding />
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function AccountOnboarding() {
  const { theme, setPreference } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, setLocale } = useI18n();
  const {
    socialBackendEnabled,
    enterGuestMode,
    signInWithCodeforces,
    configureOptionalCloudServer,
  } = useAuth();
  const { syncProgress } = useLocalCore();
  const router = useRouter();

  const [handleInput, setHandleInput] = useState('');
  const [loadingGuest, setLoadingGuest] = useState(false);
  const [loadingOidc, setLoadingOidc] = useState(false);
  const [showCloudSetup, setShowCloudSetup] = useState(false);
  const [cloudUrlDraft, setCloudUrlDraft] = useState('');
  const [savingCloud, setSavingCloud] = useState(false);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ForwardArrow = isRTL ? ArrowLeft : ArrowRight;

  const handleGuestExplore = async (overrideHandle?: string) => {
    const cleaned = (overrideHandle ?? handleInput).trim();
    if (cleaned.length < 2) {
      setErrorMsg('onboarding.invalidHandle');
      return;
    }
    setHandleInput(cleaned);
    setErrorMsg(null);
    setLoadingGuest(true);
    try {
      await enterGuestMode(cleaned);
      router.replace('/(tabs)');
    } catch (err) {
      setErrorMsg(err instanceof Error && /429|rate.limit|too many/i.test(err.message) ? 'settings.slowDown' : 'sync.errorHint');
    } finally {
      setLoadingGuest(false);
    }
  };

  const handleOidcSignIn = async () => {
    setErrorMsg(null);
    setLoadingOidc(true);
    try {
      const res = await signInWithCodeforces();
      if (res.ok) {
        router.replace('/(tabs)');
      } else if (res.errorCode === 'BACKEND_NOT_ENABLED') {
        setShowCloudSetup(true);
        setCloudNotice(t('auth.backendNotEnabled'));
      } else if (res.errorCode === 'CANCELLED') {
        setErrorMsg('auth.cancelled');
      } else if (res.error) {
        setErrorMsg('common.errorGeneric');
      }
    } finally {
      setLoadingOidc(false);
    }
  };

  const handleSaveCloudUrl = async () => {
    setErrorMsg(null);
    setCloudNotice(null);
    setSavingCloud(true);
    try {
      const res = await configureOptionalCloudServer(cloudUrlDraft);
      if (res.ok) {
        setShowCloudSetup(false);
        setCloudNotice(t('settings.cloudHealthOk', { url: cloudUrlDraft.trim() }));
      } else if (res.reason === 'INVALID') {
        setErrorMsg('settings.cloudInvalidUrl');
      } else {
        setErrorMsg('settings.cloudHealthFail');
      }
    } finally {
      setSavingCloud(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]}>
      <ArchitecturalPattern variant="splash" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Top Bar: Language & Theme */}
          <View style={[styles.topControls, rtlRow]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('settings.language')}
              onPress={() => setLocale(locale === 'en' ? 'ar' : 'en')}
              style={({ pressed }) => [
                styles.chipBtn,
                rtlRow,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Globe size={15} color={theme.colors.accentAzure} />
              <Text style={[styles.chipText, { color: theme.colors.textPrimary }]}>
                {locale === 'en' ? 'العربية' : 'English'}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('settings.appearance')}
              onPress={() => setPreference(theme.mode === 'dark' ? 'light' : 'dark')}
              style={({ pressed }) => [
                styles.chipBtn,
                rtlRow,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                pressed && { opacity: 0.75 },
              ]}
            >
              {theme.mode === 'dark' ? (
                <Sun size={15} color={theme.colors.accentGold} />
              ) : (
                <Moon size={15} color={theme.colors.accentPrimary} />
              )}
              <Text style={[styles.chipText, { color: theme.colors.textPrimary }]}>
                {theme.mode === 'dark' ? t('common.light') : t('common.dark')}
              </Text>
            </Pressable>
          </View>


          {/* Hero Identity Lockup */}
          <AscentReveal>
            <View style={styles.hero}>
              <AnodosLogo variant="splash" size={76} subtitle={t('brand.tagline')} />
              <Text style={[styles.heroHeadline, { color: theme.colors.textPrimary }]}>
                {t('onboarding.title')}
              </Text>
              <Text style={[styles.heroSubtitle, { color: theme.colors.textSecondary }]}>
                {t('onboarding.subtitle')}
              </Text>
              <View style={[styles.trustRow, rtlRow]}>
                <PillBadge
                  label={t('onboarding.featurePills.offline')}
                  tone="neutral"
                  icon={<WifiOff size={11} color={theme.colors.accentAzure} />}
                />
                <PillBadge
                  label={t('onboarding.featurePills.sqlite')}
                  tone="neutral"
                  icon={<Database size={11} color={theme.colors.accentCyan} />}
                />
                <PillBadge
                  label={t('onboarding.featurePills.ml')}
                  tone="gold"
                  icon={<Cpu size={11} color={theme.colors.accentGold} />}
                />
              </View>
            </View>
          </AscentReveal>

          {/* Live Staged First-Sync Progress Card */}
          {loadingGuest ? (
            <SyncProgressCard handle={handleInput.trim()} progress={syncProgress} />
          ) : null}

          {/* PATH 1 (PRIMARY): Local Personal Workspace — Zero Login Required */}
          <AscentReveal delay={60}>
            <SurfaceCard variant="hero">
              <ArchitecturalPattern variant="hero" />
              <View style={[styles.cardHeadRow, rtlRow]}>
                <PillBadge
                  label={t('onboarding.modeLocalBadge')}
                  tone="gold"
                  icon={<Sparkles size={11} color={theme.colors.accentGold} />}
                />
              </View>

              <Text style={[styles.modeTitle, { color: theme.colors.textPrimary }, rtlText]}>
                {t('onboarding.modeLocalTitle')}
              </Text>
              <Text style={[styles.modeDesc, { color: theme.colors.textSecondary }, rtlText]}>
                {t('onboarding.modeLocalDesc')}
              </Text>

              <View style={{ gap: SPACING.xs }}>
                <Text style={[styles.inputLabel, { color: theme.colors.textSecondary }, rtlText]}>
                  {t('onboarding.guestLabel')}
                </Text>
                <TextInput
                  testID="guest-handle-input"
                  accessibilityLabel={t('onboarding.guestLabel')}
                  value={handleInput}
                  onChangeText={setHandleInput}
                  placeholder={t('onboarding.guestPlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="go"
                  editable={!loadingGuest}
                  onSubmitEditing={() => void handleGuestExplore()}
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.colors.surfaceSubtle,
                      borderColor: theme.colors.borderStrong,
                      color: theme.colors.textPrimary,
                      direction: 'ltr', writingDirection: 'ltr', textAlign: 'left',
                    },
                  ]}
                />
              </View>

              <ActionButton
                testID="guest-explore-btn"
                label={t('onboarding.guestAction')}
                onPress={() => void handleGuestExplore()}
                loading={loadingGuest}
                variant="primary"
                trailingIcon={<ForwardArrow size={17} color={theme.colors.textOnAccent} />}
              />

              {/* Quick sample handle buttons */}
              <View style={[styles.quickRow, rtlRow]}>
                <Text style={[styles.quickLabel, { color: theme.colors.textMuted }]}>
                  {t('onboarding.quickHandlesLabel')}
                </Text>
                {QUICK_HANDLES.map((h) => (
                  <Pressable
                    key={h}
                    disabled={loadingGuest}
                    onPress={() => void handleGuestExplore(h)}
                    style={[
                      styles.quickChip,
                      { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border },
                    ]}
                  >
                    <Text style={[styles.quickChipText, { color: theme.colors.accentAzure }]}>{h}</Text>
                  </Pressable>
                ))}
              </View>
            </SurfaceCard>
          </AscentReveal>

          {errorMsg ? (
            <ErrorBanner message={t(errorMsg)} onRetry={() => setErrorMsg(null)} />
          ) : null}

          {cloudNotice ? (
            <ToastBanner message={cloudNotice} tone="info" onDismiss={() => setCloudNotice(null)} />
          ) : null}

          {/* Divider */}
          {process.env.EXPO_PUBLIC_LOCAL_ONLY !== '1' && <>
          <View style={[styles.dividerRow, rtlRow]}>
            <View style={[styles.dividerLine, { backgroundColor: theme.colors.border }]} />
            <Text style={[styles.dividerText, { color: theme.colors.textMuted }]}>{t('onboarding.or')}</Text>
            <View style={[styles.dividerLine, { backgroundColor: theme.colors.border }]} />
          </View>

          {/* PATH 2 (OPTIONAL): Cloud & Social Account Mode */}
          <AscentReveal delay={120}>
            <SurfaceCard>
              <View style={[styles.cardHeadRow, rtlRow]}>
                <PillBadge
                  label={t('onboarding.modeCloudBadge')}
                  tone="accent"
                  icon={<Cloud size={11} color={theme.colors.accentAzure} />}
                />
              </View>
              <Text style={[styles.modeTitle, { color: theme.colors.textPrimary }, rtlText]}>
                {t('onboarding.modeCloudTitle')}
              </Text>
              <Text style={[styles.modeDesc, { color: theme.colors.textSecondary }, rtlText]}>
                {t('onboarding.modeCloudDesc')}
              </Text>

              {socialBackendEnabled ? (
                <>
                  <ActionButton
                    label={t('onboarding.oidcAction')}
                    onPress={() => void handleOidcSignIn()}
                    loading={loadingOidc}
                    variant="secondary"
                    icon={<ShieldCheck size={17} color={theme.colors.accentAzure} />}
                  />
                  <Text style={[styles.securityNote, { color: theme.colors.textMuted }, rtlText]}>
                    {t('onboarding.oidcNote')}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={[styles.securityNote, { color: theme.colors.textMuted }, rtlText]}>
                    {t('onboarding.modeCloudDormant')}
                  </Text>
                  <ActionButton
                    label={showCloudSetup ? t('common.close') : t('onboarding.configureCloudCta')}
                    onPress={() => setShowCloudSetup((v) => !v)}
                    variant="ghost"
                    icon={<Cloud size={16} color={theme.colors.accentAzure} />}
                  />
                  {showCloudSetup ? (
                    <View style={{ gap: SPACING.sm }}>
                      <TextInput
                        value={cloudUrlDraft}
                        onChangeText={setCloudUrlDraft}
                        placeholder={t('settings.cloudUrlPlaceholder')}
                        placeholderTextColor={theme.colors.textMuted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.surfaceSubtle,
                            borderColor: theme.colors.borderStrong,
                            color: theme.colors.textPrimary,
                            textAlign: 'left',
                          },
                        ]}
                      />
                      <ActionButton
                        label={t('settings.cloudEnableBtn')}
                        onPress={() => void handleSaveCloudUrl()}
                        loading={savingCloud}
                        disabled={cloudUrlDraft.trim().length < 10}
                        variant="secondary"
                      />
                    </View>
                  ) : null}
                </>
              )}
            </SurfaceCard>
          </AscentReveal>

          </>}
          <Text style={[styles.disclaimer, { color: theme.colors.textMuted }]}>{t('brand.disclaimer')}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { padding: SPACING.xl, gap: SPACING.lg, paddingBottom: SPACING.section },
  communityStep: { alignSelf: 'center', width: '100%', maxWidth: 440, gap: SPACING.lg },
  topControls: { justifyContent: 'space-between', alignItems: 'center' },
  chipBtn: {
    alignItems: 'center',
    gap: 7,
    minHeight: ACCESSIBILITY.minTouchTarget,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  chipText: { ...TYPOGRAPHY.caption, fontWeight: '600' },
  hero: { alignItems: 'center', gap: SPACING.sm, marginTop: SPACING.xs },
  heroHeadline: { ...TYPOGRAPHY.h2, textAlign: 'center', marginTop: SPACING.xs },
  heroSubtitle: { ...TYPOGRAPHY.body, textAlign: 'center', maxWidth: 360 },
  trustRow: { flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: SPACING.xs },
  cardHeadRow: { justifyContent: 'space-between', alignItems: 'center' },
  modeTitle: { ...TYPOGRAPHY.h3, fontSize: 17 },
  modeDesc: { ...TYPOGRAPHY.caption },
  inputLabel: { ...TYPOGRAPHY.micro, fontWeight: '700' },
  input: {
    minHeight: 48,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    ...TYPOGRAPHY.body,
  },
  quickRow: { alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  quickLabel: { ...TYPOGRAPHY.micro },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  quickChipText: { fontSize: 11.5, fontWeight: '700' },
  securityNote: { ...TYPOGRAPHY.micro },
  dividerRow: { alignItems: 'center', gap: SPACING.md },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { ...TYPOGRAPHY.micro },
  disclaimer: { ...TYPOGRAPHY.micro, textAlign: 'center', marginTop: SPACING.xs },
});
