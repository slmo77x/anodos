import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, AppState, Platform, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SPECTRUM_THEMES, type AnodosTheme, type Spectrum, type SpectrumPreference } from '@anodos/design-tokens';
import { parseProblemKey, type ThemePreference } from '@anodos/shared';
import { CONTEST_WINDOW_MS, getContestTiming, PUBLIC_SCHEDULE_TTL_MS, resolvePublicContestWindow, type ContestTiming, type PublicContest, type PublicContestSchedule } from '@anodos/contest-intel';
import { useLocalCore } from './LocalCoreProvider';
import { scheduleAfterIdle } from '../lib/schedule-idle';
import { readStartupPreference } from '../lib/startup';
import { androidDevice } from '../lib/android-device';

const THEME_STORAGE_KEY = 'anodos:theme_preference';
const SPECTRUM_STORAGE_KEY = 'anodos:spectrum';

interface ThemeContextValue {
  theme: AnodosTheme;
  appearanceReady: boolean;
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
  reducedMotion: boolean;
  spectrum: Spectrum;
  spectrumPreference: SpectrumPreference;
  setSpectrumPreference: (pref: SpectrumPreference) => void;
  contest: PublicContest | null;
  contestTiming: ContestTiming | null;
  scheduleStale: boolean;
  upcomingContests: readonly PublicContest[];
  publicContests: readonly PublicContest[];
  isLiveContest: (id: number) => boolean;
  canRecommendProblem: (problemKey: string) => boolean;
  refreshSchedule: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: SPECTRUM_THEMES.focus.dark,
  appearanceReady: false,
  preference: 'dark',
  setPreference: () => {},
  reducedMotion: false,
  spectrum: 'focus',
  spectrumPreference: 'auto',
  setSpectrumPreference: () => {},
  contest: null,
  contestTiming: null,
  scheduleStale: false,
  upcomingContests: [],
  publicContests: [],
  isLiveContest: () => false,
  canRecommendProblem: () => true,
  refreshSchedule: async () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const { contestStore, contestRevision, refreshContestSchedule } = useLocalCore();
  const [preference, setPreferenceState] = useState<ThemePreference>('dark');
  const [spectrumPreference, setSpectrumPreferenceState] = useState<SpectrumPreference>('auto');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [schedule, setSchedule] = useState<PublicContestSchedule | null>(null);
  const [scheduleReady, setScheduleReady] = useState(false);
  const [appearanceReady, setAppearanceReady] = useState(false);
  const [bootSpectrum, setBootSpectrum] = useState<Spectrum>('focus');
  const [nowMs, setNowMs] = useState(Date.now);

  useEffect(() => {
    let mounted = true;
    const hydrate = async () => {
      const [mode, identity, native] = await Promise.all([
        readStartupPreference(() => AsyncStorage.getItem(THEME_STORAGE_KEY), null, 1_500),
        readStartupPreference(() => AsyncStorage.getItem(SPECTRUM_STORAGE_KEY), null, 1_500),
        readStartupPreference(() => androidDevice?.getAppearance() ?? Promise.resolve(undefined), undefined, 1_500),
      ]);
      if (!mounted) return;
      if (mode === 'dark' || mode === 'light' || mode === 'system') setPreferenceState(mode);
      if (identity === 'auto' || identity === 'focus' || identity === 'contest') setSpectrumPreferenceState(identity);
      if (native) setBootSpectrum(native);
      setAppearanceReady(true);
    };
    void hydrate();

    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReducedMotion)
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    let current = true;
    void contestStore?.getPublicSchedule().then((cached) => {
      if (current) setSchedule((previous) => previous?.fetchedAtMs === cached?.fetchedAtMs ? previous : cached);
    }).catch(() => {}).finally(() => { if (current) setScheduleReady(true); });
    return () => { current = false; };
  }, [contestStore, contestRevision]);

  const refreshSchedule = useCallback(async (signal?: AbortSignal, force = true) => {
    const updated = await refreshContestSchedule(signal, force);
    if (signal?.aborted) return;
    setNowMs(Date.now());
    if (updated) setSchedule((previous) => previous?.fetchedAtMs === updated.fetchedAtMs ? previous : updated);
  }, [refreshContestSchedule]);

  useEffect(() => {
    if (!contestStore) return;
    const controller = new AbortController();
    const activate = () => {
      setNowMs(Date.now());
      void refreshSchedule(controller.signal, false).catch(() => {});
    };
    const idle = scheduleAfterIdle(activate, 600);
    const interval = setInterval(() => {
      if (AppState.currentState === 'active' && (Platform.OS !== 'web' || !document.hidden)) activate();
    }, PUBLIC_SCHEDULE_TTL_MS);
    const native = AppState.addEventListener('change', (state) => { if (state === 'active') activate(); });
    const webVisibility = () => { if (!document.hidden) activate(); };
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', webVisibility);
    return () => {
      controller.abort();
      idle.cancel();
      clearInterval(interval);
      native.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', webVisibility);
    };
  }, [contestStore, refreshSchedule]);

  const window = useMemo(() => resolvePublicContestWindow(schedule, nowMs), [schedule, nowMs]);
  useEffect(() => {
    const staleAt = (schedule?.fetchedAtMs ?? 0) + PUBLIC_SCHEDULE_TTL_MS;
    const delay = Math.min(window.nextChangeMs ?? Infinity, staleAt > nowMs ? staleAt : Infinity) - Date.now();
    if (!Number.isFinite(delay)) return;
    const timeout = setTimeout(() => setNowMs(Date.now()), Math.max(0, Math.min(delay, 2_000_000_000)));
    return () => clearTimeout(timeout);
  }, [nowMs, schedule?.fetchedAtMs, window.nextChangeMs]);

  const setPreference = useCallback((pref: ThemePreference) => {
    setPreferenceState(pref);
    AsyncStorage.setItem(THEME_STORAGE_KEY, pref).catch(() => {});
  }, []);
  const setSpectrumPreference = useCallback((pref: SpectrumPreference) => {
    setSpectrumPreferenceState(pref);
    AsyncStorage.setItem(SPECTRUM_STORAGE_KEY, pref).catch(() => {});
  }, []);

  const resolvedMode = preference === 'system' ? (systemScheme === 'light' ? 'light' : 'dark') : preference;
  const spectrum = spectrumPreference === 'auto' ? (window.contest ? 'contest' : scheduleReady ? 'focus' : bootSpectrum) : spectrumPreference;
  const theme = SPECTRUM_THEMES[spectrum][resolvedMode];
  const contestTiming = window.contest ? getContestTiming(window.contest, nowMs) : null;
  const upcomingContests = useMemo(() => (schedule?.contests ?? []).filter((contest) =>
    getContestTiming(contest, nowMs) === 'upcoming',
  ), [schedule, nowMs]);
  const isLiveContest = useCallback((id: number) => window.liveContestIds.has(id), [window.liveContestIds]);
  const canRecommendProblem = useCallback((problemKey: string) => {
    const { contestId } = parseProblemKey(problemKey);
    return contestId === null || !isLiveContest(contestId);
  }, [isLiveContest]);
  const refreshFromUI = useCallback(() => refreshSchedule(), [refreshSchedule]);
  useEffect(() => {
    if (!appearanceReady || !scheduleReady) return;
    void androidDevice?.setAppearance(JSON.stringify({
      appearance: preference,
      identity: spectrumPreference,
      contest: spectrum === 'contest',
      windows: schedule?.contests.map(c => [c.startMs-CONTEST_WINDOW_MS,c.endMs+CONTEST_WINDOW_MS]) ?? [],
    })).catch(() => {});
  }, [appearanceReady,scheduleReady,preference,spectrumPreference,spectrum,schedule]);

  const value = useMemo(
    () => ({
      theme, appearanceReady, preference, setPreference, reducedMotion, spectrum, spectrumPreference, setSpectrumPreference,
      contest: window.contest, contestTiming, scheduleStale: Boolean(schedule && nowMs - schedule.fetchedAtMs >= PUBLIC_SCHEDULE_TTL_MS),
      upcomingContests, publicContests: schedule?.contests ?? [], isLiveContest, canRecommendProblem, refreshSchedule: refreshFromUI,
    }),
    [theme, appearanceReady, preference, setPreference, reducedMotion, spectrum, spectrumPreference, setSpectrumPreference,
      window.contest, contestTiming, schedule, nowMs, upcomingContests, isLiveContest, canRecommendProblem, refreshFromUI],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
