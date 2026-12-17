import type { D1Database } from '@cloudflare/workers-types';

export interface Env {
  DB: D1Database;
  APP_ENV: 'development' | 'staging' | 'production' | 'test';
  API_PUBLIC_URL: string;
  MOBILE_APP_SCHEME: string;
  CORS_ALLOWED_ORIGINS?: string;
  CF_OIDC_ISSUER: string;
  CF_OIDC_CLIENT_ID?: string;
  CF_OIDC_CLIENT_SECRET?: string;
  CF_API_BASE_URL: string;
  CF_RATE_LIMIT_MIN_INTERVAL_MS?: string;
  SESSION_SIGNING_SECRET?: string;
  SESSION_TTL_DAYS?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  AI_COACH_API_URL?: string;
  AI_COACH_API_KEY?: string;
  AI_COACH_MODEL?: string;
  EXPO_PUSH_ACCESS_TOKEN?: string;
  ENABLE_DEV_AUTH_BYPASS?: string;
  RELEASE_SITE_ONLY?: string;
  DOWNLOAD_RELEASE_BYTES?: string;
  FOUNDER_ANALYTICS_KEY?: string;
  FOUNDER_RATE_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}
