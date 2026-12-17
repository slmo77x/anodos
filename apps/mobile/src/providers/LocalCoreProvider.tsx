import {buildLabel} from '../lib/release';
import {normalizeTimezone} from '@anodos/shared';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { CodeforcesClient } from '@anodos/codeforces';
import {
  AnodosLocalRepository,
  LocalSyncService,
  SqliteRateGate,
  importLocalBackup,
  wipeAllLocalData,
  type LocalAccountRecord,
  type LocalPreferencesRecord,
  type SyncHandleResult,
  type SyncProgressEvent,
} from '@anodos/local-core';
import {
  ContestIntelStore,
  ContestIntelSync,
  type ContestSyncSummary,
  type PublicContestSchedule,
} from '@anodos/contest-intel';
import { openPlatformSqliteExecutor } from '../local/sqlite-adapter';
import { getApiBaseUrl } from '../lib/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { recommendWithLocalRepo } from '@anodos/ml';
import { scheduleAfterIdle } from '../lib/schedule-idle';
import { createStartupTask, watchStartup } from '../lib/startup';

function resolveDirectCfBaseUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const winOverride = (window as unknown as { __ANODOS_CF_API_BASE__?: string }).__ANODOS_CF_API_BASE__;
    if (typeof winOverride === 'string' && winOverride.trim()) return winOverride.trim();
    try {
      const storedOverride = window.localStorage.getItem('anodos:cf_api_base');
      if (storedOverride && storedOverride.trim()) return storedOverride.trim();
    } catch {
      // ignore storage errors
    }
  }
  return process.env.EXPO_PUBLIC_CF_API_BASE_URL ?? 'https://codeforces.com/api';
}

function resolveMinIntervalMs(): number {
  const cfBase = resolveDirectCfBaseUrl();
  // Local test harness / loopback fixture server uses 0ms spacing; real Codeforces strictly enforces >= 2100ms!
  if (cfBase.includes('127.0.0.1') || cfBase.includes('localhost')) return 0;
  return 2100;
}

export interface LocalCoreContextValue {
  isReady: boolean;
  startupError: 'failed' | 'slow' | null;
  retryStartup: () => void;
  repo: AnodosLocalRepository | null;
  syncService: LocalSyncService | null;
  cfClient: CodeforcesClient | null;
  contestStore: ContestIntelStore | null;
  contestSync: ContestIntelSync | null;
  preferences: LocalPreferencesRecord | null;
  accounts: LocalAccountRecord[];
  activeHandle: string | null;
  syncProgress: SyncProgressEvent | null;
  isBackgroundSyncing: boolean;
  isContestSyncing: boolean;
  lastSyncError: string | null;
  /** Legacy combined revision for backward compatibility */
  dataRevision: number;
  /** Scoped revisions so bookmark/goal edits never bust Analytics/Home caches */
  cfDataRevision: number;
  trainingRevision: number;
  contestRevision: number;
  activateHandle: (handle: string) => Promise<SyncHandleResult>;
  syncHandleNow: (handle?: string, force?: boolean) => Promise<SyncHandleResult | null>;
  syncContestsNow: (opts?: { forceRefreshContestIds?: number[]; maxRemoteContestsPerPass?: number }) => Promise<ContestSyncSummary | null>;
  refreshContestSchedule: (signal?: AbortSignal, force?: boolean) => Promise<PublicContestSchedule | null>;
  syncCatalogIfNeeded: (force?: boolean) => Promise<void>;
  cancelActiveSync: (handle?: string) => void;
  updateLocalPreferences: (patch: Partial<Omit<LocalPreferencesRecord, 'updatedAt'>>) => Promise<void>;
  restoreLocalBackup: (raw: string, mode: 'merge' | 'replace') => ReturnType<typeof importLocalBackup>;
  wipeEverythingLocal: () => Promise<void>;
  bumpDataRevision: () => void;
  bumpTrainingRevision: () => void;
  bumpContestRevision: () => void;
}

const LocalCoreContext = createContext<LocalCoreContextValue>({
  isReady: false,
  startupError: null,
  retryStartup: () => {},
  repo: null,
  syncService: null,
  cfClient: null,
  contestStore: null,
  contestSync: null,
  preferences: null,
  accounts: [],
  activeHandle: null,
  syncProgress: null,
  isBackgroundSyncing: false,
  isContestSyncing: false,
  lastSyncError: null,
  dataRevision: 0,
  cfDataRevision: 0,
  trainingRevision: 0,
  contestRevision: 0,
  activateHandle: async () => {
    throw new Error('LocalCore not initialized');
  },
  syncHandleNow: async () => null,
  syncContestsNow: async () => null,
  refreshContestSchedule: async () => null,
  syncCatalogIfNeeded: async () => {},
  cancelActiveSync: () => {},
  updateLocalPreferences: async () => {},
  restoreLocalBackup: async () => { throw new Error('LocalCore not initialized'); },
  wipeEverythingLocal: async () => {},
  bumpDataRevision: () => {},
  bumpTrainingRevision: () => {},
  bumpContestRevision: () => {},
});

export function LocalCoreProvider({ children }: { children: React.ReactNode }) {
  const [isReady, setIsReady] = useState(false);
  const [startupError, setStartupError] = useState<LocalCoreContextValue['startupError']>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [repo, setRepo] = useState<AnodosLocalRepository | null>(null);
  const [syncService, setSyncService] = useState<LocalSyncService | null>(null);
  const [cfClient, setCfClient] = useState<CodeforcesClient | null>(null);
  const [contestStore, setContestStore] = useState<ContestIntelStore | null>(null);
  const [contestSync, setContestSync] = useState<ContestIntelSync | null>(null);
  const [preferences, setPreferences] = useState<LocalPreferencesRecord | null>(null);
  const [accounts, setAccounts] = useState<LocalAccountRecord[]>([]);
  const [syncProgress, setSyncProgress] = useState<SyncProgressEvent | null>(null);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
  const [isContestSyncing, setIsContestSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [cfDataRevision, setCfDataRevision] = useState(0);
  const [trainingRevision, setTrainingRevision] = useState(0);
  const [contestRevision, setContestRevision] = useState(0);

  const lastBgSyncAttemptRef = useRef<number>(0);
  const activeHandleRef = useRef<string | null>(null);
  const wipingRef = useRef(false);

  const dataRevision = cfDataRevision + trainingRevision + contestRevision;

  const bumpCfRevision = useCallback(() => {
    setCfDataRevision((n) => n + 1);
  }, []);

  const bumpTrainingRevision = useCallback(() => {
    setTrainingRevision((n) => n + 1);
  }, []);

  const bumpContestRevision = useCallback(() => {
    setContestRevision((n) => n + 1);
  }, []);

  const bumpDataRevision = useCallback(() => {
    setCfDataRevision((n) => n + 1);
  }, []);

  const [startLocal] = useState(() => createStartupTask(async () => {
    const executor = await openPlatformSqliteExecutor();
    try {
      const repository = new AnodosLocalRepository(executor);
      await repository.init();

      const cfBase = resolveDirectCfBaseUrl();
      const minIntervalMs = resolveMinIntervalMs();
      const client = new CodeforcesClient({
        baseUrl: cfBase,
        minIntervalMs,
        maxRetries: minIntervalMs === 0 ? 0 : 2,
        timeoutMs: 18_000,
        externalGate: new SqliteRateGate(repository),
      });

      const relayUrl = getApiBaseUrl();
      const sync = new LocalSyncService({
        repo: repository,
        cfClient: client,
        minIntervalMs,
        relayBaseUrl: relayUrl && !relayUrl.includes('.example') ? relayUrl : null,
      });

      const cStore = new ContestIntelStore(executor);
      await cStore.init();
      const cSync = new ContestIntelSync({
        store: cStore,
        cfClient: client,
      });

      const [prefs, accs] = await Promise.all([
        repository.getPreferences(),
        repository.listAccounts(),
      ]);

      return { repository, client, sync, cStore, cSync, prefs, accs };
    } catch (error) {
      await executor.close?.().catch(() => {});
      throw error;
    }
  }));
  const retryStartup = useCallback(() => {
    setStartupError(null);
    setStartupAttempt(attempt => attempt + 1);
  }, []);

  useEffect(() => watchStartup(startLocal(), 15_000, {
    ready: ({ repository, client, sync, cStore, cSync, prefs, accs }) => {
      activeHandleRef.current = prefs.activeHandle ?? null;
      setRepo(repository);
      setCfClient(client);
      setSyncService(sync);
      setContestStore(cStore);
      setContestSync(cSync);
      setPreferences(prefs);
      setAccounts(accs);
      setStartupError(null);
      setIsReady(true);
    },
    error: setStartupError,
  }), [startLocal, startupAttempt]);

  const refreshMeta = useCallback(async (r: AnodosLocalRepository) => {
    const [prefs, accs] = await Promise.all([r.getPreferences(), r.listAccounts()]);
    activeHandleRef.current = prefs.activeHandle ?? null;
    setPreferences(prefs);
    setAccounts(accs);
  }, []);

  const cancelActiveSync = useCallback(
    (handle?: string) => {
      if (!syncService) return;
      const target = handle ?? activeHandleRef.current;
      if (target) {
        syncService.cancelSync(target);
        setSyncProgress(null);
        setIsBackgroundSyncing(false);
      }
    },
    [syncService],
  );

  /**
   * Quiet Stale-While-Revalidate background refresh: never blocks navigation,
   * never blanks screens, only bumps revision if data actually changed.
   */
  const runBackgroundRefresh = useCallback(
    (handle: string, tz: string, force = false) => {
      if (!repo || !syncService || wipingRef.current) return;
      const now = Date.now();
      if (!force && now - lastBgSyncAttemptRef.current < 30_000) return;
      lastBgSyncAttemptRef.current = now;

      setIsBackgroundSyncing(true);
      void syncService
        .syncHandle(handle, {
          force,
          timezone: tz,
          onProgress: (ev) => setSyncProgress(ev),
        })
        .then(async (res) => {
          setLastSyncError(res.warning ?? null);
          if (res.newSubmissionsCount > 0 || res.source === 'direct' || res.source === 'relay') {
            await refreshMeta(repo);
            bumpCfRevision();
          }
        })
        .catch((err) => {
          setLastSyncError(err instanceof Error ? err.message : null);
        })
        .finally(() => {
          setSyncProgress(null);
          setIsBackgroundSyncing(false);
        });
    },
    [repo, syncService, refreshMeta, bumpCfRevision],
  );

  // Schedule non-blocking background SWR sync after initial mount & on foreground return
  useEffect(() => {
    if (!isReady || !repo || !syncService || !preferences?.activeHandle) return;
    const handle = preferences.activeHandle;
    const tz = () => normalizeTimezone(preferences.timezone);
    const intervalMs = Math.max(3, preferences.syncIntervalMinutes ?? 15) * 60_000;

    const triggerIfStale = async () => {
      const state = await repo.getSyncState(handle);
      const lastSync = Math.max(state.profileSyncedAtMs, state.submissionsSyncedAtMs);
      // A backup can restore an account name without restoring its public profile cache.
      // Wait for the user's refresh in that case.
      if (!lastSync || wipingRef.current) return;
      const isStale = !state.backfillComplete || state.pendingSubmissionIds.length > 0 || Date.now() - lastSync >= intervalMs;
      if (isStale) {
        runBackgroundRefresh(handle, tz(), false);
      }
    };

    const task = scheduleAfterIdle(() => {
      void triggerIfStale();
    });

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void triggerIfStale();
      }
    });

    return () => {
      task.cancel();
      sub.remove();
    };
  }, [isReady, repo, syncService, preferences?.activeHandle, preferences?.timezone, preferences?.syncIntervalMinutes, runBackgroundRefresh]);

  const activateHandle = useCallback(
    async (rawHandle: string): Promise<SyncHandleResult> => {
      if (!repo || !syncService) throw new Error('Local database is still initializing.');
      const cleaned = rawHandle.trim();
      const prefs = await repo.getPreferences();
      const cached = await repo.getCfProfile(cleaned);

      // LOCAL DATA FIRST: If handle is already cached in SQLite, switch INSTANTLY
      // and schedule a quiet incremental refresh in the background!
      if (cached) {
        await repo.upsertAccount(cached.handle, true);
        await refreshMeta(repo);
        bumpCfRevision();
        setLastSyncError(null);
        scheduleAfterIdle(() => {
          runBackgroundRefresh(cached.handle, normalizeTimezone(prefs.timezone), false);
        });
        return {
          handle: cached.handle,
          ok: true,
          source: 'cache',
          staleFallback: false,
          newSubmissionsCount: 0,
          pendingVerdictsTracked: 0,
          backfillComplete: true,
          warning: null,
        };
      }

      // First-time handle import: stream staged progress AND allow early interaction
      // as soon as profile + rating + first submission chunk commit locally!
      return new Promise<SyncHandleResult>((resolve, reject) => {
        let settledEarly = false;

        const fullSyncPromise = syncService.syncHandle(cleaned, {
          force: true,
          timezone: normalizeTimezone(prefs.timezone),
          onProgress: (ev) => setSyncProgress(ev),
          onPartialReady: (canonical) => {
            if (settledEarly) return;
            settledEarly = true;
            setIsBackgroundSyncing(true);
            void repo
              .upsertAccount(canonical, true)
              .then(() => refreshMeta(repo))
              .then(() => {
                bumpCfRevision();
                resolve({
                  handle: canonical,
                  ok: true,
                  source: 'direct',
                  staleFallback: false,
                  newSubmissionsCount: 0,
                  pendingVerdictsTracked: 0,
                  backfillComplete: false,
                  warning: null,
                });
              })
              .catch(() => {});
          },
        });

        fullSyncPromise
          .then(async (res) => {
            setLastSyncError(res.warning ?? null);
            await repo.upsertAccount(res.handle, true);
            await refreshMeta(repo);
            bumpCfRevision();
            // Lazily warm catalog strictly in background after interactions
            scheduleAfterIdle(() => {
              void syncService
                .syncCatalog()
                .then((catRes) => {
                  if (catRes.source !== 'cache' && catRes.count > 0) {
                    bumpTrainingRevision();
                  }
                })
                .catch(() => {});
            });
            if (!settledEarly) {
              resolve(res);
            }
          })
          .catch((err) => {
            setLastSyncError(err instanceof Error ? err.message : 'Sync failed');
            if (!settledEarly) {
              reject(err);
            }
          })
          .finally(() => {
            setSyncProgress(null);
            setIsBackgroundSyncing(false);
          });
      });
    },
    [repo, syncService, refreshMeta, bumpCfRevision, bumpTrainingRevision, runBackgroundRefresh],
  );

  const syncHandleNow = useCallback(
    async (handle?: string, force = true): Promise<SyncHandleResult | null> => {
      if (!repo || !syncService) return null;
      const target = handle ?? preferences?.activeHandle;
      if (!target) return null;
      const tz = normalizeTimezone(preferences?.timezone);
      setIsBackgroundSyncing(true);
      try {
        const res = await syncService.syncHandle(target, {
          force,
          timezone: tz,
          onProgress: (ev) => setSyncProgress(ev),
        });
        setLastSyncError(res.warning ?? null);
        await refreshMeta(repo);
        if (res.newSubmissionsCount > 0 || force) {
          bumpCfRevision();
        }
        return res;
      } catch (err) {
        setLastSyncError(err instanceof Error ? err.message : 'Sync failed');
        throw err;
      } finally {
        setSyncProgress(null);
        setIsBackgroundSyncing(false);
      }
    },
    [repo, syncService, preferences?.activeHandle, preferences?.timezone, refreshMeta, bumpCfRevision],
  );

  const contestSyncAbortRef = useRef<AbortController | null>(null);
  const contestSyncInFlightRef = useRef<boolean>(false);
  const contestWorkRef = useRef(new Set<Promise<unknown>>());
  const trackContestWork = useCallback(async <T,>(operation: Promise<T>) => {
    contestWorkRef.current.add(operation);
    try {
      return await operation;
    } finally {
      contestWorkRef.current.delete(operation);
    }
  }, []);

  const refreshContestSchedule = useCallback(
    (signal?: AbortSignal, force = false) => contestSync && !wipingRef.current
      ? trackContestWork(contestSync.refreshPublicSchedule(signal, force))
      : Promise.resolve(null),
    [contestSync, trackContestWork],
  );

  const syncContestsNow = useCallback(
    async (
      opts: { forceRefreshContestIds?: number[]; maxRemoteContestsPerPass?: number } = {},
    ): Promise<ContestSyncSummary | null> => {
      if (!repo || !contestSync || wipingRef.current) return null;
      const target = preferences?.activeHandle;
      if (!target) return null;
      if (contestSyncInFlightRef.current) {
        contestSyncAbortRef.current?.abort();
      }
      const controller = new AbortController();
      contestSyncAbortRef.current = controller;
      contestSyncInFlightRef.current = true;
      setIsContestSyncing(true);
      try {
        const res = await trackContestWork(contestSync.syncContests(repo, target, {
          forceRefreshContestIds: opts.forceRefreshContestIds,
          maxRemoteContestsPerPass: opts.maxRemoteContestsPerPass ?? 5,
          signal: controller.signal,
        }));
        if (!controller.signal.aborted) {
          bumpContestRevision();
          if (res.analyzed > 0 || res.updated > 0) {
            bumpTrainingRevision();
          }
        }
        return res;
      } catch {
        return null;
      } finally {
        if (contestSyncAbortRef.current === controller) {
          contestSyncInFlightRef.current = false;
          setIsContestSyncing(false);
        }
      }
    },
    [repo, contestSync, preferences?.activeHandle, bumpContestRevision, bumpTrainingRevision, trackContestWork],
  );

  // Non-blocking Local-First Contest Intelligence warm-up after interactions settle
  useEffect(() => {
    if (!isReady || !repo || !contestSync || !preferences?.activeHandle) return;
    const handle = preferences.activeHandle;
    const controller = new AbortController();

    const task = scheduleAfterIdle(() => {
      void (async () => {
        try {
          const state = await repo.getSyncState(handle);
          if (!state.profileSyncedAtMs || controller.signal.aborted || wipingRef.current) return;
          const localRes = await trackContestWork(contestSync.analyzeFromLocalRepo(repo, handle, { maxContests: 30 }));
          if (controller.signal.aborted || wipingRef.current) return;
          if (localRes.analyzed > 0 || localRes.updated > 0 || localRes.pending > 0) {
            bumpContestRevision();
          }
          // Quiet budgeted remote enrichment for up to 2 recent/pending contests
          if (!contestSyncInFlightRef.current) {
            contestSyncAbortRef.current = controller;
            contestSyncInFlightRef.current = true;
            setIsContestSyncing(true);
            try {
              const remoteRes = await trackContestWork(contestSync.syncContests(repo, handle, {
                maxRemoteContestsPerPass: 2,
                signal: controller.signal,
                localSummary: localRes,
              }));
              if (!controller.signal.aborted && (remoteRes.analyzed > 0 || remoteRes.updated > 0)) {
                bumpContestRevision();
                bumpTrainingRevision();
              }
            } finally {
              if (contestSyncAbortRef.current === controller) {
                contestSyncInFlightRef.current = false;
                setIsContestSyncing(false);
              }
            }
          }
        } catch {
          // Offline or restricted CF API — local baseline stays intact
        }
      })();
    });

    return () => {
      task.cancel();
      controller.abort();
    };
  }, [isReady, repo, contestSync, preferences?.activeHandle, cfDataRevision, bumpContestRevision, bumpTrainingRevision, trackContestWork]);

  // Refresh the per-account snapshot even if the training tab isn't mounted.
  const coachCache = useQueryClient();
  useEffect(() => {
    const handle = preferences?.activeHandle;
    if (!isReady || !repo || !handle || !preferences?.mlEnabled || isBackgroundSyncing) return;
    const task = scheduleAfterIdle(() => {
      if (handle !== activeHandleRef.current) return;
      void coachCache.prefetchQuery({
        queryKey: ['training-recs-local-v4', handle, buildLabel, cfDataRevision, trainingRevision],
        queryFn: async () => ({
          items: (await recommendWithLocalRepo(repo, handle, { limit: 15 })).recommendations,
        }),
        staleTime: 30_000,
        retry: false,
      });
    }, 1800);
    return () => task.cancel();
  }, [coachCache, isReady, repo, preferences?.activeHandle, preferences?.mlEnabled,
    cfDataRevision, trainingRevision, isBackgroundSyncing]);

  const syncCatalogIfNeeded = useCallback(
    async (force = false) => {
      if (!syncService) return;
      const res = await syncService.syncCatalog({ force });
      if (res.source !== 'cache' && res.count > 0) {
        bumpTrainingRevision();
      }
    },
    [syncService, bumpTrainingRevision],
  );

  const updateLocalPreferences = useCallback(
    async (patch: Partial<Omit<LocalPreferencesRecord, 'updatedAt'>>) => {
      if (!repo) return;
      const updated = await repo.updatePreferences(patch);
      activeHandleRef.current = updated.activeHandle ?? null;
      setPreferences(updated);
      // Only bump training revision if ML preference changed, or CF revision if activeHandle/timezone changed
      if (patch.activeHandle !== undefined || patch.timezone !== undefined) {
        bumpCfRevision();
      } else if (patch.mlEnabled !== undefined) {
        bumpTrainingRevision();
      }
    },
    [repo, bumpCfRevision, bumpTrainingRevision],
  );

  const reloadLocalPreferences = useCallback(async () => {
    if (!repo) return;
    await refreshMeta(repo);
    bumpCfRevision();
    bumpTrainingRevision();
    bumpContestRevision();
  }, [repo, refreshMeta, bumpCfRevision, bumpTrainingRevision, bumpContestRevision]);

  const changeLocalStore = useCallback(async <T,>(
    operation: (source: AnodosLocalRepository) => Promise<T>,
  ) => {
    if (!repo || wipingRef.current) throw new Error('The local store is busy.');
    wipingRef.current = true;
    contestSyncAbortRef.current?.abort();
    const change = async () => {
      await Promise.allSettled(contestWorkRef.current);
      const result = await operation(repo);
      await reloadLocalPreferences();
      return result;
    };
    try {
      return await (syncService ? syncService.runWithoutSync(change) : change());
    } finally {
      wipingRef.current = false;
    }
  }, [repo, syncService, reloadLocalPreferences]);

  const wipeEverythingLocal = useCallback(() => changeLocalStore(wipeAllLocalData), [changeLocalStore]);
  const restoreLocalBackup = useCallback(
    (raw: string, mode: 'merge' | 'replace') => changeLocalStore((source) => importLocalBackup(source, raw, mode)),
    [changeLocalStore],
  );

  const value = useMemo<LocalCoreContextValue>(
    () => ({
      isReady,
      startupError,
      retryStartup,
      repo,
      syncService,
      cfClient,
      contestStore,
      contestSync,
      preferences,
      accounts,
      activeHandle: preferences?.activeHandle ?? null,
      syncProgress,
      isBackgroundSyncing,
      isContestSyncing,
      lastSyncError,
      dataRevision,
      cfDataRevision,
      trainingRevision,
      contestRevision,
      activateHandle,
      syncHandleNow,
      syncContestsNow,
      refreshContestSchedule,
      syncCatalogIfNeeded,
      cancelActiveSync,
      updateLocalPreferences,
      restoreLocalBackup,
      wipeEverythingLocal,
      bumpDataRevision,
      bumpTrainingRevision,
      bumpContestRevision,
    }),
    [
      isReady,
      startupError,
      retryStartup,
      repo,
      syncService,
      cfClient,
      contestStore,
      contestSync,
      preferences,
      accounts,
      syncProgress,
      isBackgroundSyncing,
      isContestSyncing,
      lastSyncError,
      dataRevision,
      cfDataRevision,
      trainingRevision,
      contestRevision,
      activateHandle,
      syncHandleNow,
      syncContestsNow,
      refreshContestSchedule,
      syncCatalogIfNeeded,
      cancelActiveSync,
      updateLocalPreferences,
      restoreLocalBackup,
      wipeEverythingLocal,
      bumpDataRevision,
      bumpTrainingRevision,
      bumpContestRevision,
    ],
  );

  return <LocalCoreContext.Provider value={value}>{children}</LocalCoreContext.Provider>;
}

export function useLocalCore() {
  return useContext(LocalCoreContext);
}
