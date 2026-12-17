import type { ExpoConfig, ConfigContext } from 'expo/config';

const release = require('./release.json');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveApiUrl(): string {
  const buildProfile = process.env.EAS_BUILD_PROFILE ?? '';
  const isDeviceBuild =
    buildProfile === 'preview' ||
    buildProfile === 'preview-social' ||
    buildProfile === 'production' ||
    process.env.ANODOS_STRICT_API_URL === '1';

  const raw = (process.env.EXPO_PUBLIC_API_URL ?? '').trim();

  // ANODOS v2.0 Local-First: Personal analytics, calendar, goals, plans, practice sessions,
  // achievements, and on-device ML work 100% locally without any backend server.
  // Therefore, omitting EXPO_PUBLIC_API_URL on preview/production builds produces a clean
  // Local-First personal APK without pointing to localhost.
  if (!raw) {
    if (isDeviceBuild || process.env.EXPO_PUBLIC_LOCAL_ONLY === '1') {
      return '';
    }
    return 'http://localhost:8787';
  }

  // Whenever an optional social/multiplayer backend URL IS configured on device builds,
  // strictly validate that it is a reachable HTTPS endpoint (never localhost, HTTP, or placeholder).
  if (isDeviceBuild) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(`[ANODOS Build Guard] Invalid EXPO_PUBLIC_API_URL: "${raw}".`);
    }
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== 'https:' ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.example') ||
      host.endsWith('.local')
    ) {
      throw new Error(
        `[ANODOS Build Guard] Unsafe EXPO_PUBLIC_API_URL "${raw}" for physical-device "${buildProfile || 'strict'}" build. Optional social backend must be a reachable HTTPS endpoint (Android 9+ blocks cleartext HTTP and localhost points to the phone itself). Leave EXPO_PUBLIC_API_URL empty for pure Local-First personal builds.`,
      );
    }
  }

  return raw.replace(/\/+$/, '');
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = resolveApiUrl();
  const easProjectId = (process.env.EAS_PROJECT_ID ?? '').trim();
  const isSideBySidePreview = process.env.ANODOS_SIDEBYSIDE_PREVIEW === '1';
  const isLivingDistribution = process.env.ANODOS_LIVING_DISTRIBUTION === '1';
  if (isLivingDistribution && isSideBySidePreview) throw new Error('Select exactly one Android build variant.');
  if (isLivingDistribution && process.env.EXPO_PUBLIC_CF_API_BASE_URL) {
    throw new Error('Distribution uses the official Codeforces endpoint.');
  }
  const appName = isSideBySidePreview ? 'ANODOS v3 Preview' : 'ANODOS';
  const appScheme = isLivingDistribution ? 'anodos-living' : isSideBySidePreview ? 'anodos-v3preview' : 'anodos';
  const androidPackage = isLivingDistribution ? 'com.anodos.app.living' : isSideBySidePreview ? 'com.anodos.app.v3preview' : 'com.anodos.app';
  const iosBundleId = isSideBySidePreview ? 'com.anodos.app.v3preview' : 'com.anodos.app';

  return {
    ...config,
    name: appName,
    slug: 'anodos',
    version: release.version,
    orientation: 'portrait',
    scheme: appScheme,
    userInterfaceStyle: 'automatic',
    icon: './assets/icon.png',
    ios: {
      supportsTablet: true,
      bundleIdentifier: iosBundleId,
      buildNumber: '13',
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        CFBundleLocalizations: ['en', 'ar'],
      },
    },
    android: {
      package: androidPackage,
      versionCode: release.globalCode,
      allowBackup: false,
      blockedPermissions: ['android.permission.SCHEDULE_EXACT_ALARM', 'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'],
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#0D0D18',
      },
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            {
              scheme: appScheme,
              host: 'auth',
              pathPrefix: '/callback',
            },
            {
              scheme: appScheme,
              host: 'challenge',
            },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
    },
    web: {
      bundler: 'metro',
      output: 'single',
      favicon: './assets/favicon.png',
    },
    plugins: [
      'expo-router',
      'expo-secure-store',
      'expo-sqlite',
      'expo-localization',
      './plugins/withAnodosDevice.cjs',
      [
        'expo-splash-screen',
        {
          image: './assets/splash-icon.png',
          imageWidth: 216,
          resizeMode: 'contain',
          backgroundColor: '#0D0D18',
        },
      ],
      [
        'expo-notifications',
        {
          icon: './assets/notification-icon.png',
          color: '#4169FF',
        },
      ],
    ],
    experiments: {
      typedRoutes: true,
    },
    extra: {
      apiUrl,
      socialBackendConfigured: apiUrl.length > 0,
      architecture: 'local-first-ml-v3',
      appEnv: process.env.EAS_BUILD_PROFILE ?? 'development',
      ...(UUID_RE.test(easProjectId) ? { eas: { projectId: easProjectId } } : {}),
    },
  };
};
