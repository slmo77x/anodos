import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {buildLabel} from '../src/lib/release';
import { useQueryClient } from '@tanstack/react-query';
import {
  Cloud,
  CloudOff,
  Download,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react-native';
import { RADII, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type { LocaleCode, ProfileVisibility, ThemePreference } from '@anodos/shared';
import { exportLocalBackup, importLegacyCloudExport } from '@anodos/local-core';
import { useTheme } from '../src/providers/ThemeProvider';
import { useI18n } from '../src/providers/I18nProvider';
import { useAuth } from '../src/providers/AuthProvider';
import { useLocalCore } from '../src/providers/LocalCoreProvider';
import { apiFetch, hasRuntimeCloudOverride } from '../src/lib/api-client';
import { clearCoachDeviceState, coachAlertPreferencesChanged } from '../src/lib/coach-alerts';
import { CoachAlertSettings } from '../src/components/CoachAlertSettings';
import { clearPersistedQueryCache } from '../src/lib/offline-cache';
import { communityLearning } from '../src/community-learning/local';
import { CommunityLearningCard } from '../src/components/CommunityLearningCard';
import {
  ActionButton,
  PillBadge,
  ScreenHeader,
  SectionHeader,
  SegmentedControl,
  SurfaceCard,
  ToastBanner,
} from '../src/components/UiPrimitives';

const COMMON_TIMEZONES = [
  'device',
  'Asia/Damascus',
  'UTC',
  'Asia/Riyadh',
  'Africa/Cairo',
  'Europe/Athens',
  'Europe/London',
  'America/New_York',
  'Asia/Tokyo',
];

export default function SettingsScreen() {
  const { theme, preference, setPreference, spectrumPreference, setSpectrumPreference } = useTheme();
  const { t, locale, isRTL, rtlRow, rtlText, setLocale } = useI18n();
  const {
    mode,
    socialBackendEnabled,
    cloudServerUrl,
    activeHandle,
    preferences,
    timezone,
    updatePreferences,
    configureOptionalCloudServer,
    disableOptionalCloudServer,
    signInWithCodeforces,
    signOut,
    clearLocalSession,
  } = useAuth();
  const {
    repo,
    preferences: localPrefs,
    restoreLocalBackup,
    updateLocalPreferences,
    wipeEverythingLocal,
    bumpDataRevision,
  } = useLocalCore();
  const router = useRouter();
  const qc = useQueryClient();



  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: 'info' | 'success' | 'warning' | 'danger' } | null>(null);
  const [visibility, setVisibility] = useState<ProfileVisibility>('public');
  const [showImportBox, setShowImportBox] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [confirmWipeArmed, setConfirmWipeArmed] = useState(false);
  const [confirmReplaceArmed, setConfirmReplaceArmed] = useState(false);
  const [changingLocalData, setChangingLocalData] = useState(false);

  // Optional Cloud Mode setup state
  const [cloudUrlInput, setCloudUrlInput] = useState(cloudServerUrl);
  const [checkingCloud, setCheckingCloud] = useState(false);

  const handleThemeChange = (next: ThemePreference) => {
    setPreference(next);
    updatePreferences({ theme: next }).catch(() => {});
  };

  const handleLocaleChange = (next: LocaleCode) => {
    setStatusMsg(null);
    setLocale(next);
    updatePreferences({ locale: next }).catch(() => {});
  };

  const handleTimezoneSelect = async (tz: string) => {
    await updateLocalPreferences({ timezone: tz });
    setStatusMsg({ text: t('settings.timezoneSaved', { tz: tz==='device' ? Intl.DateTimeFormat().resolvedOptions().timeZone : tz }), tone: 'success' });
    qc.invalidateQueries();
  };

  const handleExportLocalBackup = async () => {
    if (!repo) return;
    try {
      const envelope = await exportLocalBackup(repo);
      const json = JSON.stringify(envelope, null, 2);
      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'anodos-backup.json';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1_000);
        setStatusMsg({ text: t('settings.backupExported'), tone: 'success' });
        return;
      }
      const result = await Share.share({ message: json, title: t('settings.exportBackup') });
      if (result.action === Share.sharedAction) {
        setStatusMsg({ text: t('settings.backupExported'), tone: 'success' });
      }
    } catch (err) {
      setStatusMsg({ text: t('common.errorGeneric'), tone: 'danger' });
    }
  };

  const handleImportLocalBackup = async (importMode: 'merge' | 'replace') => {
    if (!repo || !importDraft.trim() || changingLocalData) return;
    if (importMode === 'replace' && !confirmReplaceArmed) {
      setConfirmReplaceArmed(true);
      setStatusMsg({ text: t('settings.replaceConfirmPrompt'), tone: 'warning' });
      return;
    }
    setChangingLocalData(true);
    try {
      const res = await restoreLocalBackup(importDraft.trim(), importMode);
      setImportDraft('');
      setShowImportBox(false);
      setConfirmReplaceArmed(false);
      qc.clear();
      await clearPersistedQueryCache();
      const restoredPrefs = await repo.getPreferences();
      setPreference(restoredPrefs.theme);
      setLocale(restoredPrefs.locale);
      setStatusMsg({
        text: t('settings.backupImported', {
          goals: res.importedGoals,
          plans: res.importedPlans,
          sessions: res.importedSessions,
          saved: res.importedSaved,
        }),
        tone: 'success',
      });
    } catch {
      setConfirmReplaceArmed(false);
      setStatusMsg({ text: t('settings.backupImportError'), tone: 'danger' });
    } finally {
      setChangingLocalData(false);
    }
  };

  const handleEnableOptionalCloud = async () => {
    setCheckingCloud(true);
    try {
      const res = await configureOptionalCloudServer(cloudUrlInput);
      if (res.ok) {
        setStatusMsg({ text: t('settings.cloudHealthOk', { url: cloudUrlInput.trim() }), tone: 'success' });
      } else if (res.reason === 'INVALID') {
        setStatusMsg({ text: t('settings.cloudInvalidUrl'), tone: 'warning' });
      } else {
        setStatusMsg({ text: t('settings.cloudHealthFail'), tone: 'danger' });
      }
    } finally {
      setCheckingCloud(false);
    }
  };

  const handleDisableOptionalCloud = async () => {
    await disableOptionalCloudServer();
    setCloudUrlInput('');
    setStatusMsg({ text: t('settings.cloudDisabledMsg'), tone: 'info' });
  };

  const handlePullLegacyCloudData = async () => {
    if (!repo || !activeHandle || mode !== 'authenticated') return;
    try {
      const cloud = await apiFetch<Record<string, unknown>>('/api/v1/auth/export');
      const res = await importLegacyCloudExport(repo, activeHandle, cloud);
      bumpDataRevision();
      qc.invalidateQueries();
      setStatusMsg({
        text: t('settings.migrateSuccess', {
          goals: res.importedGoals,
          saved: res.importedSaved,
          sessions: res.importedSessions,
        }),
        tone: 'success',
      });
    } catch (err) {
      setStatusMsg({ text: t('common.errorGeneric'), tone: 'danger' });
    }
  };

  const [confirmReset,setConfirmReset]=useState(false);
  const handleResetMlModel = async () => {
    if (!repo || !activeHandle) return;
    if (!confirmReset) {setConfirmReset(true);return}
    setConfirmReset(false);
    await updateLocalPreferences({mlEnabled:false});
    await repo.resetMlState(activeHandle ?? undefined);
    bumpDataRevision();
    qc.invalidateQueries();
    setStatusMsg({ text: t('settings.resetMlDone'), tone: 'info' });
  };

  const handleWipeAllLocal = async () => {
    if (changingLocalData) return;
    if (!confirmWipeArmed) {
      setConfirmWipeArmed(true);
      setStatusMsg({ text: t('settings.wipeConfirmPrompt'), tone: 'warning' });
      return;
    }
    setConfirmWipeArmed(false);
    setChangingLocalData(true);
    try {
      await communityLearning.reset();
      await clearLocalSession({ forgetLocalIdentity: true });
      await wipeEverythingLocal();
      qc.clear();
      await clearPersistedQueryCache();
      await clearCoachDeviceState().catch(() => {});
      await AsyncStorage.clear();
      coachAlertPreferencesChanged();
      router.replace('/onboarding');
    } catch {
      setStatusMsg({ text: t('settings.wipeError'), tone: 'danger' });
    } finally {
      setChangingLocalData(false);
    }
  };

  const handleClearCache = async () => {
    qc.clear();
    await clearPersistedQueryCache().catch(() => {});
    setStatusMsg({ text: t('settings.cacheCleared'), tone: 'info' });
  };

  const handleDisconnectCf = async () => {
    try {
      await apiFetch('/api/v1/auth/disconnect-cf', { method: 'POST' });
      await clearLocalSession();
      setStatusMsg({ text: t('settings.disconnectedMsg'), tone: 'info' });
    } catch (err) {
      setStatusMsg({ text: t('common.errorGeneric'), tone: 'danger' });
    }
  };

  const handleDeleteAccount = async () => {
    try {
      await apiFetch('/api/v1/auth/account', { method: 'DELETE' });
      await clearLocalSession();
      setStatusMsg({ text: t('settings.deletedAccountMsg'), tone: 'warning' });
    } catch (err) {
      setStatusMsg({ text: t('common.errorGeneric'), tone: 'danger' });
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.colors.canvas }]} edges={['top']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <ScreenHeader title={t('settings.title')} onBack={() => router.back()} />


        {statusMsg ? (
          <ToastBanner
            message={statusMsg.text}
            tone={statusMsg.tone}
            onDismiss={() => setStatusMsg(null)}
          />
        ) : null}

        {/* Appearance & Language */}
        <SurfaceCard>
          <SectionHeader title={t('settings.appearance')} />
          <SectionHeader title={t('spectrum.title')} />
          <SegmentedControl
            value={spectrumPreference}
            onChange={setSpectrumPreference}
            options={[
              { key: 'auto', label: t('spectrum.auto') },
              { key: 'focus', label: t('spectrum.focus') },
              { key: 'contest', label: t('spectrum.contest') },
            ]}
          />
          <SegmentedControl<ThemePreference>
            value={preference}
            onChange={handleThemeChange}
            options={[
              { key: 'dark', label: t('settings.themeDark') },
              { key: 'light', label: t('settings.themeLight') },
              { key: 'system', label: t('settings.themeSystem') },
            ]}
          />

          <SectionHeader title={t('settings.language')} />
          <SegmentedControl<LocaleCode>
            value={locale}
            onChange={handleLocaleChange}
            options={[
              { key: 'en', label: 'English' },
              { key: 'ar', label: 'العربية' },
            ]}
          />
        </SurfaceCard>

        {/* Timezone */}
        <SurfaceCard>
          <SectionHeader title={`${t('settings.timezone')} (${timezone})`} />
          <View style={[styles.chipWrap, rtlRow]}>
            {COMMON_TIMEZONES.map((tz) => {
              const active = tz === (localPrefs?.timezone ?? timezone);
              return (
                <Pressable
                  accessibilityRole="radio" accessibilityState={{checked:active}} key={tz}
                  onPress={() => void handleTimezoneSelect(tz)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.colors.accentPrimary : theme.colors.surfaceSubtle,
                      borderColor: active ? theme.colors.accentPrimary : theme.colors.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.colors.textOnAccent : theme.colors.textSecondary, fontSize: 11.5, fontWeight: '600' }}>
                    {tz==='device' ? (locale==='ar'?'توقيت الجهاز تلقائياً':'Automatic · device time') :
                      tz==='Asia/Damascus' ? (locale==='ar'?'سوريا — دمشق (UTC+3)':'Syria — Damascus (UTC+3)') : tz}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </SurfaceCard>

        {process.env.EXPO_PUBLIC_LOCAL_ONLY !== '1' && <CommunityLearningCard />}
        <CoachAlertSettings />

        {/* Personal data and coach preferences */}
        <SurfaceCard>
          <SectionHeader
            title={t('settings.localSectionTitle')}
            subtitle={t('settings.localSectionDesc')}
          />

          {socialBackendEnabled && <View style={[styles.toggleRow, rtlRow]}>
            <Text style={[{ color: theme.colors.textPrimary, fontSize: 13.5, flex: 1 }, rtlText]}>
              {t('settings.relayToggle')}
            </Text>
            <View style={{ direction: 'ltr' }}>
              <Switch
                accessibilityLabel={t('settings.relayToggle')}
                value={localPrefs?.relayFallbackEnabled ?? true}
                onValueChange={(v) => updateLocalPreferences({ relayFallbackEnabled: v }).catch(() => {})}
              />
            </View>
          </View>}
          <View style={[styles.toggleRow, rtlRow]}>
            <Text style={[{ color: theme.colors.textPrimary, fontSize: 13.5, flex: 1 }, rtlText]}>
              {t('settings.mlToggle')}
            </Text>
            <View style={{ direction: 'ltr' }}>
              <Switch
                accessibilityLabel={t('settings.mlToggle')}
                value={localPrefs?.mlEnabled ?? true}
                onValueChange={(v) => updateLocalPreferences({ mlEnabled: v }).catch(() => setStatusMsg({text:t('common.errorGeneric'),tone:'danger'}))}
              />
            </View>
          </View>

          <Pressable
            testID="export-local-backup-btn"
            onPress={() => void handleExportLocalBackup()}
            style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
          >
            <Download size={17} color={theme.colors.accentAzure} />
            <Text style={[styles.actionLabel, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
              {t('settings.exportBackup')}
            </Text>
          </Pressable>

          <Pressable
            testID="toggle-import-backup-btn"
            onPress={() => {
              setConfirmReplaceArmed(false);
              setShowImportBox((v) => !v);
            }}
            style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
          >
            <Upload size={17} color={theme.colors.accentCyan} />
            <Text style={[styles.actionLabel, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
              {showImportBox ? t('settings.importBackupClose') : t('settings.importBackupOpen')}
            </Text>
          </Pressable>

          {showImportBox ? (
            <View style={styles.importBox}>
              <TextInput
                testID="import-backup-input"
                value={importDraft}
                onChangeText={(value) => {
                  setImportDraft(value);
                  setConfirmReplaceArmed(false);
                }}
                placeholder={t('settings.importPlaceholder')}
                placeholderTextColor={theme.colors.textMuted}
                multiline
                style={[
                  styles.importInput,
                  {
                    backgroundColor: theme.colors.surfaceSubtle,
                    borderColor: theme.colors.borderStrong,
                    color: theme.colors.textPrimary,
                    textAlign: isRTL ? 'right' : 'left',
                  },
                ]}
              />
              <View style={[styles.importBtns, rtlRow]}>
                <ActionButton
                  testID="import-backup-merge-btn"
                  label={t('settings.mergeBackup')}
                  disabled={changingLocalData || !importDraft.trim()}
                  onPress={() => void handleImportLocalBackup('merge')}
                  variant="primary"
                  style={{ flex: 1, minHeight: 42 }}
                />
                <ActionButton
                  testID="import-backup-replace-btn"
                  label={t(confirmReplaceArmed ? 'settings.confirmReplace' : 'settings.replaceLocal')}
                  disabled={changingLocalData || !importDraft.trim()}
                  onPress={() => void handleImportLocalBackup('replace')}
                  variant="gold"
                  style={{ flex: 1, minHeight: 42 }}
                />
              </View>
            </View>
          ) : null}

          <Pressable
            testID="reset-ml-model-btn"
            onPress={() => void handleResetMlModel()}
            style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
          >
            <RotateCcw size={17} color={theme.colors.accentGold} />
            <Text style={[styles.actionLabel, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
              {confirmReset ? (locale==='ar'?'تأكيد حذف بيانات التخصيص وإيقافه':'Confirm deletion and turn off personalization') : t('settings.resetMlBtn')}
            </Text>
          </Pressable>

          <Pressable
            testID="wipe-local-data-btn"
            onPress={() => void handleWipeAllLocal()}
            style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.dangerMuted, borderColor: theme.colors.danger }]}
          >
            <Trash2 size={17} color={theme.colors.danger} />
            <Text style={[styles.actionLabel, { color: theme.colors.danger, flex: 1 }, rtlText]}>
              {confirmWipeArmed ? t('settings.wipeConfirmPrompt') : t('settings.wipeLocalBtn')}
            </Text>
          </Pressable>
        </SurfaceCard>

        {process.env.EXPO_PUBLIC_LOCAL_ONLY !== '1' && <SurfaceCard>
          <SectionHeader title={t('settings.cloudSectionTitle')} />
          <View style={[rtlRow, { alignItems: 'center', gap: 8 }]}>
            <PillBadge
              label={socialBackendEnabled ? t('settings.cloudStatusOn') : t('settings.cloudStatusOff')}
              tone={socialBackendEnabled ? 'success' : 'neutral'}
              icon={
                socialBackendEnabled ? (
                  <Cloud size={11} color={theme.colors.success} />
                ) : (
                  <CloudOff size={11} color={theme.colors.textMuted} />
                )
              }
            />
          </View>

          <TextInput
            value={cloudUrlInput}
            onChangeText={setCloudUrlInput}
            placeholder={t('settings.cloudUrlPlaceholder')}
            placeholderTextColor={theme.colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={[
              styles.urlInput,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.borderStrong,
                color: theme.colors.textPrimary,
              },
            ]}
          />

          <View style={[styles.importBtns, rtlRow]}>
            <ActionButton
              label={t('settings.cloudEnableBtn')}
              onPress={() => void handleEnableOptionalCloud()}
              loading={checkingCloud}
              disabled={cloudUrlInput.trim().length < 10}
              variant="secondary"
              icon={<Cloud size={15} color={theme.colors.accentAzure} />}
              style={{ flex: 1 }}
            />
          </View>

          {socialBackendEnabled && mode !== 'authenticated' ? (
            <ActionButton
              label={t('onboarding.oidcAction')}
              onPress={() => void signInWithCodeforces()}
              variant="primary"
              icon={<ShieldCheck size={16} color={theme.colors.textOnAccent} />}
            />
          ) : null}

          {hasRuntimeCloudOverride() ? (
            <ActionButton
              label={t('settings.cloudDisableBtn')}
              onPress={() => void handleDisableOptionalCloud()}
              variant="ghost"
              icon={<CloudOff size={15} color={theme.colors.textSecondary} />}
            />
          ) : null}
        </SurfaceCard>}

        {/* Optional Cloud Account & Social Privacy (Authenticated) */}
        {mode === 'authenticated' && preferences ? (
          <>
            <SurfaceCard>
              <SectionHeader title={t('settings.privacy')} />
              <SegmentedControl<ProfileVisibility>
                value={visibility}
                onChange={(v) => {
                  setVisibility(v);
                  updatePreferences({ profileVisibility: v }).catch(() => {});
                }}
                options={[
                  { key: 'public', label: t('settings.visPublic') },
                  { key: 'friends', label: t('settings.visFriends') },
                  { key: 'private', label: t('settings.visPrivate') },
                ]}
              />

              <View style={[styles.toggleRow, rtlRow]}>
                <Text style={[{ color: theme.colors.textPrimary, fontSize: 13.5, flex: 1 }, rtlText]}>
                  {t('settings.allowChallenges')}
                </Text>
                <Switch
                  value={preferences.allowChallenges}
                  onValueChange={(v) => updatePreferences({ allowChallenges: v }).catch(() => {})}
                />
              </View>
              <View style={[styles.toggleRow, rtlRow]}>
                <Text style={[{ color: theme.colors.textPrimary, fontSize: 13.5, flex: 1 }, rtlText]}>
                  {t('settings.notifyChallenges')}
                </Text>
                <Switch
                  value={preferences.notifyChallenges}
                  onValueChange={(v) => updatePreferences({ notifyChallenges: v }).catch(() => {})}
                />
              </View>
            </SurfaceCard>

            <SurfaceCard>
              <SectionHeader title={t('settings.cloudAccountControls')} />
              <Pressable
                onPress={() => void handlePullLegacyCloudData()}
                style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
              >
                <Download size={17} color={theme.colors.accentAzure} />
                <Text style={[styles.actionLabel, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
                  {t('settings.migrateLegacyCloud')}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleDisconnectCf()}
                style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.warningMuted, borderColor: theme.colors.warning }]}
              >
                <Unlink size={17} color={theme.colors.warning} />
                <Text style={[styles.actionLabel, { color: theme.colors.warning, flex: 1 }, rtlText]}>
                  {t('settings.disconnectCf')}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleDeleteAccount()}
                style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.dangerMuted, borderColor: theme.colors.danger }]}
              >
                <Trash2 size={17} color={theme.colors.danger} />
                <Text style={[styles.actionLabel, { color: theme.colors.danger, flex: 1 }, rtlText]}>
                  {t('settings.deleteAccount')}
                </Text>
              </Pressable>
            </SurfaceCard>
          </>
        ) : null}

        {/* Cache & Footer */}
        <SurfaceCard>
          <Pressable
            onPress={() => void handleClearCache()}
            style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
          >
            <Text style={[styles.actionLabel, { color: theme.colors.textPrimary, flex: 1 }, rtlText]}>
              {t('settings.clearCache')}
            </Text>
          </Pressable>
          {mode === 'authenticated' ? (
            <Pressable
              onPress={async () => {
                await signOut();
                router.replace('/onboarding');
              }}
              style={[styles.actionRow, rtlRow, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}
            >
              <Text style={[styles.actionLabel, { color: theme.colors.danger, flex: 1 }, rtlText]}>
                {t('profile.signOut')}
              </Text>
            </Pressable>
          ) : null}
          <ActionButton testID="open-support" wrapLabel variant="secondary" label={t('settings.support')} onPress={()=>router.push('/about?page=support')}/>
          <ActionButton testID="open-about" wrapLabel variant="secondary" label={t('settings.about')} onPress={()=>router.push('/about')}/>
          <Text style={{ color: theme.colors.textMuted, fontSize: 13, textAlign: 'center', marginTop: 4 }}>
            {t('settings.footerVersion',{version:buildLabel})}
          </Text>
        </SurfaceCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
  chipWrap: { flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: RADII.pill, borderWidth: 1 },
  toggleRow: { justifyContent: 'space-between', alignItems: 'center', minHeight: 46, gap: SPACING.sm },
  actionRow: {
    minHeight: 50,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    gap: SPACING.md,
  },
  actionLabel: { ...TYPOGRAPHY.bodyStrong },
  previewBox: { borderRadius: RADII.md, borderWidth: 1, padding: SPACING.md },
  importBox: { gap: SPACING.sm },
  importInput: {
    minHeight: 88,
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    fontSize: 12.5,
    textAlignVertical: 'top',
  },
  urlInput: {
    minHeight: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    ...TYPOGRAPHY.body,
  },
  importBtns: { gap: SPACING.sm },
});
