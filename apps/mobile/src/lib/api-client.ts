import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

const RUNTIME_CLOUD_URL_KEY = 'anodos:optional_cloud_url';

const extraApiUrl = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
const publicApiUrl = process.env.EXPO_PUBLIC_API_URL;
const fallbackApiUrl = typeof extraApiUrl === 'string' ? extraApiUrl : (publicApiUrl ?? '');
// The Web export can reuse a cached Expo manifest. Honor the URL inlined for this bundle.
const webApiUrl = Platform.OS === 'web' ? publicApiUrl : undefined;
const BUILD_API_URL = (webApiUrl ?? fallbackApiUrl).trim().replace(/\/+$/, '');

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

let runtimeCloudUrl: string | null = null;
let activeBearerToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
const reachabilityListeners = new Set<(reachable: boolean) => void>();
const cloudConfigListeners = new Set<(url: string) => void>();

export function setApiBearerToken(token: string | null): void {
  activeBearerToken = token;
}

export function setOnUnauthorizedHandler(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

export function subscribeApiReachability(cb: (reachable: boolean) => void): () => void {
  reachabilityListeners.add(cb);
  return () => {
    reachabilityListeners.delete(cb);
  };
}

export function subscribeCloudConfigChange(cb: (url: string) => void): () => void {
  cloudConfigListeners.add(cb);
  return () => {
    cloudConfigListeners.delete(cb);
  };
}

function notifyReachability(reachable: boolean): void {
  for (const cb of reachabilityListeners) {
    try {
      cb(reachable);
    } catch {
      // ignore listener errors
    }
  }
}

function notifyCloudConfig(): void {
  const current = getApiBaseUrl();
  for (const cb of cloudConfigListeners) {
    try {
      cb(current);
    } catch {
      // ignore listener errors
    }
  }
}

export function validateOptionalCloudUrl(raw: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, reason: 'EMPTY' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'INVALID' };
  }
  const host = parsed.hostname.toLowerCase();
  const isNative = Platform.OS !== 'web';
  if (
    parsed.protocol !== 'https:' ||
    (isNative && (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0')) ||
    host.endsWith('.example') ||
    host.endsWith('.local')
  ) {
    return { ok: false, reason: 'UNSAFE_PROTOCOL' };
  }
  return { ok: true, normalized: trimmed };
}

export async function hydrateRuntimeCloudApiUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(RUNTIME_CLOUD_URL_KEY);
    if (saved) {
      const check = validateOptionalCloudUrl(saved);
      runtimeCloudUrl = check.ok ? check.normalized : null;
    } else {
      runtimeCloudUrl = null;
    }
  } catch {
    runtimeCloudUrl = null;
  }
  notifyCloudConfig();
  return getApiBaseUrl();
}

export async function setRuntimeCloudApiUrl(url: string | null): Promise<void> {
  if (!url || !url.trim()) {
    runtimeCloudUrl = null;
    await AsyncStorage.removeItem(RUNTIME_CLOUD_URL_KEY).catch(() => {});
    notifyCloudConfig();
    return;
  }
  const check = validateOptionalCloudUrl(url);
  if (!check.ok) {
    throw new ApiClientError('INVALID_CLOUD_URL', 'Optional cloud URL must be a valid HTTPS endpoint.', 400);
  }
  runtimeCloudUrl = check.normalized;
  await AsyncStorage.setItem(RUNTIME_CLOUD_URL_KEY, check.normalized).catch(() => {});
  notifyCloudConfig();
}

export async function checkCloudServerHealth(url: string): Promise<boolean> {
  const check = validateOptionalCloudUrl(url);
  if (!check.ok) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(`${check.normalized}/api/v1/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export function getApiBaseUrl(): string {
  if(process.env.EXPO_PUBLIC_LOCAL_ONLY==='1') return '';
  return (runtimeCloudUrl ?? BUILD_API_URL).replace(/\/+$/, '');
}

export function hasRuntimeCloudOverride(): boolean {
  return Boolean(runtimeCloudUrl);
}

export function isSocialBackendConfigured(): boolean {
  return getApiBaseUrl().length > 0;
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    token?: string | null;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiClientError(
      'SOCIAL_BACKEND_NOT_CONFIGURED',
      'Optional social & multiplayer backend is not configured in this Local-First build. All personal analytics, training, and on-device ML features work directly on your phone.',
      503,
    );
  }
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const authToken = options.token !== undefined ? options.token : activeBearerToken;
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
    notifyReachability(true);
  } catch (err) {
    notifyReachability(false);
    throw new ApiClientError(
      'NETWORK_OFFLINE',
      err instanceof Error ? err.message : 'Network request failed',
      0,
    );
  }

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const errObj = (json as { error?: { code?: string; message?: string } } | null)?.error;
    if (res.status === 401 && authToken && onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
    throw new ApiClientError(
      errObj?.code ?? 'HTTP_ERROR',
      errObj?.message ?? `Request failed with status ${res.status}`,
      res.status,
    );
  }

  return json as T;
}
