import { androidDevice } from './android-device';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { DAY, DEFAULT_ALERTS, type CoachAlertPreferences } from './coach-alert-rules';

export const alertSettingsKey = 'anodos:coach_alert_preferences';
export const alertStateKey = 'anodos:coach_alert_state';
export const alertPrefix = 'anodos-local-';
const listeners = new Set<() => void>();
export function watchCoachAlertPreferences(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function coachAlertPreferencesChanged() { listeners.forEach(listener => listener()); }
export async function readCoachAlertPreferences(): Promise<CoachAlertPreferences> {
  try {
    const value = JSON.parse(await AsyncStorage.getItem(alertSettingsKey) ?? '{}') as Partial<CoachAlertPreferences>;
    const prefs = { ...DEFAULT_ALERTS, ...value };
    for (const key of ['quietStart','quietEnd','streakAt'] as const) {
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(prefs[key])) prefs[key] = DEFAULT_ALERTS[key];
    }
    // Fold legacy sub-options into their parent categories. A disabled category always wins.
    if(!prefs.training) {prefs.streak=false; prefs.long=false;}
    if(!prefs.achievements) prefs.results=false;
    return prefs;
  } catch { return DEFAULT_ALERTS; }
}

const channels = {
  training: ['Training and streaks', 'التدريب والاستمرارية'],
  contests: ['Contests', 'المسابقات'],
  achievements: ['Achievements', 'الإنجازات'],
  results: ['Results and reports', 'النتائج والتقارير'],
} as const;
export async function ensureCoachChannels(locale: 'en' | 'ar') {
  if (Platform.OS !== 'android') return;
  await Promise.all(Object.entries(channels).map(([key,labels]) => Notifications.setNotificationChannelAsync(alertPrefix+key,{
    name:labels[locale === 'ar' ? 1 : 0], importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    sound:'default',
  })));
}

export async function enableCoachAlerts(locale: 'en' | 'ar'): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  await ensureCoachChannels(locale);
  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) return true;
  return existing.canAskAgain && (await Notifications.requestPermissionsAsync()).granted;
}

export async function clearCoachDeviceState() {
  if (Platform.OS !== 'android') return;
  await androidDevice?.setWidget('{}');
  const requests = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(requests.filter(item => item.identifier.startsWith(alertPrefix)).map(item =>
    Notifications.cancelScheduledNotificationAsync(item.identifier),
  ));
  await AsyncStorage.removeItem(alertStateKey);
}

export function updateCoachLastVisit(lastVisit: number, now: number) {
  // A brief stop and resume is the same visit. An active session ends when the UI is backgrounded.
  return !lastVisit || now-lastVisit > DAY || now-lastVisit > 60_000 ? now : lastVisit;
}

if (Platform.OS === 'android') Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: AppState.currentState !== 'active',
    shouldShowList: true,
    shouldPlaySound: AppState.currentState !== 'active',
    shouldSetBadge: false,
  }),
});
