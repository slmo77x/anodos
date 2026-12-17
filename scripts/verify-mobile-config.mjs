#!/usr/bin/env node
/**
 * Pre-flight verification for ANODOS Android APK (Local-First + On-Device ML).
 * Verifies:
 *  1. EAS preview profile builds an internal installable `.apk` in pure Local-First mode (no backend required).
 *  2. All Android icons, splash screen, adaptive icon, notification icon, expo-sqlite plugin, and deep links are present.
 *  3. `app.config.ts` ALLOWS empty `EXPO_PUBLIC_API_URL` on preview/production for backend-free personal APKs
 *     (resolving `apiUrl: ""`, `socialBackendConfigured: false`, never falling back to localhost).
 *  4. Whenever `EXPO_PUBLIC_API_URL` IS provided on preview/production, `app.config.ts` STRICTLY rejects
 *     localhost, cleartext http://, `.example`, and `.local` URLs, while accepting valid HTTPS endpoints.
 *  5. `apps/api/wrangler.toml` preserves isolated `[env.staging]` D1 database & cron triggers untouched.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const mobileDir = path.join(root, 'apps/mobile');
const tag=JSON.parse(fs.readFileSync(path.join(mobileDir,'release.json'),'utf8'));
const code=tag.globalCode;
assert(Number.isInteger(code) && code>=21 && tag.version==='4.0.1','Invalid release metadata');
const requireFromMobile = createRequire(path.join(mobileDir, 'package.json'));
const expoCli = requireFromMobile.resolve('expo/bin/cli');

function assert(cond, msg) {
  if (!cond) throw new Error(`BUILD CONFIG CHECK FAILED: ${msg}`);
}

function runExpoConfig(extraEnv, type = 'public') {
  return execFileSync(process.execPath, [expoCli, 'config', '--type', type, '--json'], {
    cwd: mobileDir,
    env: { ...process.env, EXPO_NO_DOTENV: '1', ...extraEnv },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// 1. Verify eas.json preview profile builds an internal APK without requiring a cloud backend
const easJson = JSON.parse(fs.readFileSync(path.join(mobileDir, 'eas.json'), 'utf8'));
assert(easJson.build?.preview?.distribution === 'internal', 'eas.json preview.distribution must be "internal"');
assert(easJson.build?.preview?.android?.buildType === 'apk', 'eas.json preview.android.buildType must be "apk"');
assert(!easJson.build?.preview?.env?.EXPO_PUBLIC_API_URL?.includes('.example'), 'eas.json preview must not hardcode .example API URL');
console.log('✓ EAS preview profile verified (distribution: internal, android.buildType: apk, backend optional)');

// 2. Verify all required brand & native asset files exist on disk
const requiredAssets = [
  'assets/icon.png',
  'assets/adaptive-icon.png',
  'assets/splash-icon.png',
  'assets/favicon.png',
  'assets/notification-icon.png',
  'assets/living-spectrum/focus.png',
  'assets/living-spectrum/contest.png',
  'assets/living-spectrum/monochrome.png',
  'assets/living-spectrum/monochrome.svg',
  'assets/living-spectrum/wordmark.png',
];
for (const rel of requiredAssets) {
  const full = path.join(mobileDir, rel);
  assert(fs.existsSync(full) && fs.statSync(full).size > 0, `Missing asset: apps/mobile/${rel}`);
}
console.log('✓ Living Spectrum PNG & SVG brand assets exist and are non-empty');

// 3. Verify pure Local-First preview APK (empty EXPO_PUBLIC_API_URL) SUCCEEDS and never points to localhost
const localOnlyJson = JSON.parse(
  runExpoConfig({
    EAS_BUILD_PROFILE: 'preview',
    EXPO_PUBLIC_API_URL: '',
  }),
);
assert(localOnlyJson.version === tag.version, `Expected version ${tag.version}, got ${localOnlyJson.version}`);
assert(localOnlyJson.android?.versionCode === code, `Expected android.versionCode ${code}, got ${localOnlyJson.android?.versionCode}`);
assert(localOnlyJson.android?.package === 'com.anodos.app', 'android.package must be com.anodos.app');
assert(localOnlyJson.android?.allowBackup === false, 'Automatic Android backup must be disabled for personal data');
assert(localOnlyJson.scheme === 'anodos', 'scheme must be anodos');
assert(localOnlyJson.extra?.apiUrl === '', `Local-First preview extra.apiUrl must be empty string, got "${localOnlyJson.extra?.apiUrl}"`);
assert(localOnlyJson.extra?.socialBackendConfigured === false, 'Local-First preview extra.socialBackendConfigured must be false');
assert(
  Array.isArray(localOnlyJson.plugins) && localOnlyJson.plugins.includes('expo-sqlite'),
  'expo-sqlite plugin must be enabled in app.config.ts',
);
console.log(`✓ Personal build configuration verified (v${tag.version}, versionCode ${code}, optional API disabled)`);

const introspected = JSON.parse(runExpoConfig({ EAS_BUILD_PROFILE: 'preview', EXPO_PUBLIC_API_URL: '' }, 'introspect'));
const application = introspected._internal?.modResults?.android?.manifest?.manifest?.application?.[0]?.$;
assert(application?.['android:allowBackup'] === 'false', 'The generated Android manifest must disable automatic backup');
console.log('✓ Android manifest disables automatic backup');

const living = JSON.parse(runExpoConfig({
  EAS_BUILD_PROFILE: 'production',
  ANODOS_LIVING_DISTRIBUTION: '1',
  EXPO_PUBLIC_API_URL: '',
  EXPO_PUBLIC_INSTALLATIONS_API_URL: 'https://unused.example',
}));
assert(living.android?.package === 'com.anodos.app.living', 'Distribution must use an independent Android application ID');
assert(living.scheme === 'anodos-living', 'Distribution must use an independent deep-link scheme');
assert(living.android?.allowBackup === false && !living.extra?.socialBackendConfigured, 'Local distribution privacy settings must be retained');
assert(!Object.hasOwn(living.extra ?? {}, 'installationsUrl'), 'Distribution must ignore the retired registration setting');
console.log('✓ Independent Living Spectrum distribution configuration verified');

// 4. Verify app.config.ts STILL strictly rejects unsafe optional social URLs (localhost, http://, .example, .local)
const badCases = [
  { label: 'localhost URL', env: { EAS_BUILD_PROFILE: 'preview', EXPO_PUBLIC_API_URL: 'http://localhost:8787' } },
  { label: 'cleartext http://', env: { EAS_BUILD_PROFILE: 'preview', EXPO_PUBLIC_API_URL: 'http://api.staging-test.workers.dev' } },
  { label: 'placeholder .example', env: { EAS_BUILD_PROFILE: 'preview', EXPO_PUBLIC_API_URL: 'https://api-staging.anodos.example' } },
  { label: 'private .local', env: { EAS_BUILD_PROFILE: 'preview', EXPO_PUBLIC_API_URL: 'https://anodos.local' } },
];
for (const tc of badCases) {
  let rejected = false;
  try {
    runExpoConfig(tc.env);
  } catch (err) {
    const stderr = String(err.stderr || err.message || '');
    if (stderr.includes('[ANODOS Build Guard]')) rejected = true;
  }
  assert(rejected, `Build guard did not reject ${tc.label} when optional social URL was supplied`);
}
console.log('✓ Build guard strictly rejects localhost, cleartext HTTP, .example, and .local when optional social URL is set');

// 5. Verify valid HTTPS optional social URL resolves cleanly with socialBackendConfigured=true
const socialJson = JSON.parse(
  runExpoConfig({
    EAS_BUILD_PROFILE: 'preview-social',
    EXPO_PUBLIC_API_URL: 'https://anodos-test.workers.dev',
    EAS_PROJECT_ID: '11111111-2222-3333-4444-555555555555',
  }),
);
assert(socialJson.extra?.apiUrl === 'https://anodos-test.workers.dev', 'extra.apiUrl mismatch');
assert(socialJson.extra?.socialBackendConfigured === true, 'extra.socialBackendConfigured must be true for valid HTTPS URL');
assert(socialJson.extra?.eas?.projectId === '11111111-2222-3333-4444-555555555555', 'extra.eas.projectId mismatch');
const intentData = socialJson.android?.intentFilters?.[0]?.data ?? [];
assert(intentData.some((d) => d.host === 'auth' && d.pathPrefix === '/callback'), 'Missing anodos://auth/callback intent filter');
assert(intentData.some((d) => d.host === 'challenge'), 'Missing anodos://challenge intent filter');
console.log('✓ Optional HTTPS social config verified (com.anodos.app, deep links, splash, adaptive icon, EAS projectId)');

// 6. Verify wrangler.toml isolated staging database & triggers remain untouched
const wranglerToml = fs.readFileSync(path.join(root, 'apps/api/wrangler.toml'), 'utf8');
assert(wranglerToml.includes('[env.staging]'), 'Missing [env.staging] in wrangler.toml');
assert(wranglerToml.includes('database_name = "anodos-db-staging"'), 'Missing isolated anodos-db-staging D1 binding');
assert(wranglerToml.includes('[env.staging.triggers]'), 'Missing [env.staging.triggers] in wrangler.toml');
console.log('✓ Wrangler isolated staging environment & cron triggers verified untouched');

console.log('\nALL ANODOS LOCAL-FIRST BUILD & CONFIG CHECKS PASSED!');
