import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {normalizeTimezone} from '@anodos/shared';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import type { UserPreferences, UserSummary } from '@anodos/shared';
import {
  apiFetch,
  checkCloudServerHealth,
  getApiBaseUrl,
  hydrateRuntimeCloudApiUrl,
  isSocialBackendConfigured,
  setApiBearerToken,
  setOnUnauthorizedHandler,
  setRuntimeCloudApiUrl,
  subscribeCloudConfigChange,
  validateOptionalCloudUrl,
} from '../lib/api-client';
import { useLocalCore } from './LocalCoreProvider';
import { readStartupPreference } from '../lib/startup';

const SECURE_TOKEN_KEY = 'anodos_session_token';
const GUEST_HANDLE_KEY = 'anodos:guest_handle';
const PKCE_VERIFIER_KEY = 'anodos:pkce_verifier';
const PKCE_STATE_KEY = 'anodos:pkce_state';

async function saveSecretToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(SECURE_TOKEN_KEY, token);
  } else {
    await SecureStore.setItemAsync(SECURE_TOKEN_KEY, token, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  }
}

async function readSecretToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return AsyncStorage.getItem(SECURE_TOKEN_KEY);
  }
  return SecureStore.getItemAsync(SECURE_TOKEN_KEY);
}

async function deleteSecretToken(): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.removeItem(SECURE_TOKEN_KEY);
  } else {
    await SecureStore.deleteItemAsync(SECURE_TOKEN_KEY);
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function generatePkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const randomBytes = await Crypto.getRandomBytesAsync(32);
  const codeVerifier = bytesToBase64Url(randomBytes);
  const digestB64 = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    codeVerifier,
    { encoding: Crypto.CryptoEncoding.BASE64 },
  );
  const codeChallenge = digestB64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return { codeVerifier, codeChallenge };
}

export interface AuthContextValue {
  isReady: boolean;
  /**
   * 'authenticated' = Optional Cloud OIDC linked (enables Arena/Friends/Squads)
   * 'guest'         = Local-First Mode (ALL personal analytics, calendar, goals, plans, ML & sessions work 100% locally!)
   * 'unauthenticated' = No Codeforces handle configured yet
   */
  mode: 'unauthenticated' | 'guest' | 'authenticated';
  socialBackendEnabled: boolean;
  cloudServerUrl: string;
  user: UserSummary | null;
  preferences: UserPreferences | null;
  activeHandle: string | null;
  timezone: string;
  enterGuestMode: (handle: string) => Promise<void>;
  configureOptionalCloudServer: (rawUrl: string) => Promise<{ ok: boolean; reason?: 'INVALID' | 'UNREACHABLE' }>;
  disableOptionalCloudServer: () => Promise<void>;
  signInWithCodeforces: () => Promise<{ ok: boolean; error?: string; errorCode?: string }>;
  completeOidcCallback: (ticket: string, state: string) => Promise<void>;
  refreshMe: () => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences> & { profileVisibility?: string; displayName?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  clearLocalSession: (options?: { forgetLocalIdentity?: boolean }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  isReady: false,
  mode: 'unauthenticated',
  socialBackendEnabled: false,
  cloudServerUrl: '',
  user: null,
  preferences: null,
  activeHandle: null,
  timezone: 'UTC',
  enterGuestMode: async () => {},
  configureOptionalCloudServer: async () => ({ ok: false }),
  disableOptionalCloudServer: async () => {},
  signInWithCodeforces: async () => ({ ok: false }),
  completeOidcCallback: async () => {},
  refreshMe: async () => {},
  updatePreferences: async () => {},
  signOut: async () => {},
  clearLocalSession: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const local = useLocalCore();
  const [authHydrated, setAuthHydrated] = useState(false);
  const [user, setUser] = useState<UserSummary | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [fallbackGuestHandle, setFallbackGuestHandle] = useState<string | null>(null);
  const [cloudServerUrl, setCloudServerUrl] = useState<string>(() => getApiBaseUrl());
  const sessionRevision = useRef(0);

  useEffect(() => {
    return subscribeCloudConfigChange((nextUrl) => setCloudServerUrl(nextUrl));
  }, []);

  const clearLocalSession = useCallback(async (options?: { forgetLocalIdentity?: boolean }) => {
    sessionRevision.current++;
    setApiBearerToken(null);
    setUser(null);
    setPreferences(null);
    if (options?.forgetLocalIdentity) {
      setFallbackGuestHandle(null);
      await Promise.all([deleteSecretToken(), AsyncStorage.removeItem(GUEST_HANDLE_KEY)]);
    } else {
      await deleteSecretToken().catch(() => {});
    }
  }, []);

  const refreshMe = useCallback(async () => {
    if (!isSocialBackendConfigured()) return;
    const revision = sessionRevision.current;
    const data = await apiFetch<{ user: UserSummary; preferences: UserPreferences }>('/api/v1/auth/me');
    if (revision !== sessionRevision.current) return;
    setUser(data.user);
    setPreferences(data.preferences);
  }, []);

  useEffect(() => {
    setOnUnauthorizedHandler(() => {
      void clearLocalSession();
    });
    return () => setOnUnauthorizedHandler(null);
  }, [clearLocalSession]);

  // Hydrate local handle & optional cloud session non-blockingly:
  // Local-First startup NEVER waits on optional cloud network latency!
  useEffect(() => {
    if (!local.isReady) return;
    let mounted = true;
    const revision = sessionRevision.current;
    (async () => {
      try {
        const legacyGuest = local.activeHandle ? null : await readStartupPreference(
          () => AsyncStorage.getItem(GUEST_HANDLE_KEY), null, 1_500,
        );
        if (!mounted) return;
        if (revision !== sessionRevision.current) {
          setAuthHydrated(true);
          return;
        }
        // Migrate any pre-v2.0 AsyncStorage guest handle into local SQLite cleanly
        if (legacyGuest && !local.activeHandle && local.repo) {
          setFallbackGuestHandle(legacyGuest);
          void local.repo.upsertAccount(legacyGuest, true).catch(() => {});
        }

        // Mark app interactive IMMEDIATELY using local SQLite state!
        if (mounted) setAuthHydrated(true);

        // Verify OIDC in the background so offline startup stays responsive.
        const [, token] = await Promise.all([
          hydrateRuntimeCloudApiUrl(),
          readSecretToken().catch(() => null),
        ]);
        if (!mounted || revision !== sessionRevision.current) return;
        setCloudServerUrl(getApiBaseUrl());
        if (token && revision === sessionRevision.current && isSocialBackendConfigured()) {
          setApiBearerToken(token);
          void apiFetch<{ user: UserSummary; preferences: UserPreferences }>('/api/v1/auth/me', {
            token,
          })
            .then(async (me) => {
              if (!mounted || revision !== sessionRevision.current) return;
              setUser(me.user);
              setPreferences(me.preferences);
              if (local.repo && !local.activeHandle) {
                await local.repo.upsertAccount(me.user.handle, true).catch(() => {});
              }
            })
            .catch(() => {
              // Optional cloud server unreachable or offline: preserve local-first experience silently!
            });
        }
      } catch {
        if (mounted) setAuthHydrated(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [local.isReady]);

  const configureOptionalCloudServer = useCallback(
    async (rawUrl: string): Promise<{ ok: boolean; reason?: 'INVALID' | 'UNREACHABLE' }> => {
      const check = validateOptionalCloudUrl(rawUrl);
      if (!check.ok) {
        return { ok: false, reason: 'INVALID' };
      }
      const healthy = await checkCloudServerHealth(check.normalized);
      if (!healthy) {
        return { ok: false, reason: 'UNREACHABLE' };
      }
      await setRuntimeCloudApiUrl(check.normalized);
      return { ok: true };
    },
    [],
  );

  const disableOptionalCloudServer = useCallback(async () => {
    await clearLocalSession();
    await setRuntimeCloudApiUrl(null);
  }, [clearLocalSession]);

  /**
   * Local-First Handle Activation: connects directly to official Codeforces API
   * and populates local SQLite.
   */
  const enterGuestMode = useCallback(
    async (rawHandle: string) => {
      const res = await local.activateHandle(rawHandle);
      setFallbackGuestHandle(res.handle);
      await AsyncStorage.setItem(GUEST_HANDLE_KEY, res.handle).catch(() => {});
    },
    [local],
  );

  const completeOidcCallback = useCallback(
    async (ticket: string, state: string) => {
      const [storedVerifier, storedState] = await Promise.all([
        AsyncStorage.getItem(PKCE_VERIFIER_KEY),
        AsyncStorage.getItem(PKCE_STATE_KEY),
      ]);
      if (!storedVerifier || storedState !== state) {
        throw new Error('PKCE state mismatch. Please restart sign-in.');
      }
      const res = await apiFetch<{
        token: string;
        user: UserSummary;
        preferences: UserPreferences;
      }>('/api/v1/auth/oidc/exchange', {
        method: 'POST',
        body: {
          ticket,
          state,
          codeVerifier: storedVerifier,
          deviceLabel: `ANODOS ${Platform.OS}`,
        },
      });
      await Promise.all([
        saveSecretToken(res.token),
        AsyncStorage.removeItem(PKCE_VERIFIER_KEY),
        AsyncStorage.removeItem(PKCE_STATE_KEY),
      ]);
      setApiBearerToken(res.token);
      setUser(res.user);
      setPreferences(res.preferences);
      await AsyncStorage.setItem(GUEST_HANDLE_KEY, res.user.handle).catch(() => {});
      void local.activateHandle(res.user.handle).catch(() => {});
    },
    [local],
  );

  const signInWithCodeforces = useCallback(async (): Promise<{ ok: boolean; error?: string; errorCode?: string }> => {
    if (!isSocialBackendConfigured()) {
      return {
        ok: false,
        errorCode: 'BACKEND_NOT_ENABLED',
        error:
          'Optional Cloud server is not enabled yet. Enter your Codeforces handle to use Local Personal Workspace, or enable an HTTPS Cloud server in Settings.',
      };
    }
    try {
      const { codeVerifier, codeChallenge } = await generatePkcePair();
      const mobileRedirectUri = Linking.createURL('auth/callback');
      const started = await apiFetch<{ authorizationUrl: string; state: string }>('/api/v1/auth/oidc/start', {
        method: 'POST',
        body: { codeChallenge, mobileRedirectUri },
      });

      await Promise.all([
        AsyncStorage.setItem(PKCE_VERIFIER_KEY, codeVerifier),
        AsyncStorage.setItem(PKCE_STATE_KEY, started.state),
      ]);

      const result = await WebBrowser.openAuthSessionAsync(started.authorizationUrl, mobileRedirectUri);
      if (result.type === 'success' && result.url) {
        const parsed = Linking.parse(result.url);
        const ticket = typeof parsed.queryParams?.ticket === 'string' ? parsed.queryParams.ticket : null;
        const returnedState = typeof parsed.queryParams?.state === 'string' ? parsed.queryParams.state : null;
        if (ticket && returnedState) {
          await completeOidcCallback(ticket, returnedState);
          return { ok: true };
        }
      }
      return { ok: false, errorCode: 'CANCELLED', error: 'Sign-in was cancelled before completion.' };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'START_FAILED',
        error: err instanceof Error ? err.message : 'Unable to start Codeforces OpenID Connect sign-in.',
      };
    }
  }, [completeOidcCallback]);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences> & { profileVisibility?: string; displayName?: string }) => {
      // Always persist personal preferences locally to SQLite first
      await local.updateLocalPreferences({
        ...(patch.theme ? { theme: patch.theme } : {}),
        ...(patch.locale ? { locale: patch.locale } : {}),
        ...(patch.timezone ? { timezone: patch.timezone } : {}),
        ...(patch.quietHoursStart !== undefined ? { quietHoursStart: patch.quietHoursStart } : {}),
        ...(patch.quietHoursEnd !== undefined ? { quietHoursEnd: patch.quietHoursEnd } : {}),
      });
      // Sync optional social/cloud preferences only when OIDC is linked
      if (user) {
        try {
          const res = await apiFetch<{ preferences: UserPreferences }>('/api/v1/auth/preferences', {
            method: 'PATCH',
            body: patch,
          });
          setPreferences(res.preferences);
        } catch {
          // Local preference already persisted safely offline
        }
      }
    },
    [user, local],
  );

  const signOut = useCallback(async () => {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Clear local cloud token regardless of network reachability
    }
    await clearLocalSession();
  }, [clearLocalSession]);

  const [deviceTimezone,setDeviceTimezone] = useState(()=>normalizeTimezone('device'));
  useEffect(()=>{
    const listener=AppState.addEventListener('change',state=>{
      if(state==='active') setDeviceTimezone(normalizeTimezone('device'));
    });
    return ()=>listener.remove();
  },[]);

  const activeHandle = local.activeHandle ?? user?.handle ?? fallbackGuestHandle;
  const mode = user ? 'authenticated' : activeHandle ? 'guest' : 'unauthenticated';
  const preference = local.preferences?.timezone ?? preferences?.timezone ?? 'device';
  const timezone = preference==='device' ? deviceTimezone : normalizeTimezone(preference);
  const isReady = local.isReady && authHydrated;
  const socialBackendEnabled = cloudServerUrl.length > 0;

  const value = useMemo<AuthContextValue>(
    () => ({
      isReady,
      mode,
      socialBackendEnabled,
      cloudServerUrl,
      user,
      preferences,
      activeHandle,
      timezone,
      enterGuestMode,
      configureOptionalCloudServer,
      disableOptionalCloudServer,
      signInWithCodeforces,
      completeOidcCallback,
      refreshMe,
      updatePreferences,
      signOut,
      clearLocalSession,
    }),
    [
      isReady,
      mode,
      socialBackendEnabled,
      cloudServerUrl,
      user,
      preferences,
      activeHandle,
      timezone,
      enterGuestMode,
      configureOptionalCloudServer,
      disableOptionalCloudServer,
      signInWithCodeforces,
      completeOidcCallback,
      refreshMe,
      updatePreferences,
      signOut,
      clearLocalSession,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
