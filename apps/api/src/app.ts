import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { AppError, sanitizeErrorResponse } from '@anodos/shared';
import type { CodeforcesClient } from '@anodos/codeforces';
import type { Env } from './env.js';
import { logger } from './lib/logger.js';
import { generateUuid } from './lib/crypto.js';
import { attachIpHash, type AuthMiddlewareEnv } from './middleware/auth.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';
import { createCfRoutes } from './routes/cf.js';
import { createAuthRoutes } from './routes/auth.js';
import { createAnalyticsRoutes } from './routes/analytics.js';
import { createTrainingRoutes } from './routes/training.js';
import { createSocialRoutes } from './routes/social.js';
import { createArenaRoutes } from './routes/arena.js';
import { createAchievementRoutes } from './routes/achievements.js';
import { createNotificationAndReportRoutes } from './routes/notifications.js';
import { createAdminRoutes } from './routes/admin.js';
import { createReleaseRoutes } from './routes/release.js';

export interface AppVariables {
  requestId: string;
}

export interface CreateAppOptions {
  getCfClient?: (env: Env) => CodeforcesClient;
  oidcFetchFn?: typeof fetch;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = new Hono<AuthMiddlewareEnv>();

  // Release traffic bypasses the social API's request logging and D1 IP buckets.
  app.route('/', createReleaseRoutes());
  app.use('*', async (c, next) => c.env?.RELEASE_SITE_ONLY === 'true' ? c.body(null, 404) : next());

  // Request correlation ID & structured latency logging
  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? generateUuid();
    c.set('requestId', requestId);
    const start = Date.now();
    await next();
    const durationMs = Date.now() - start;
    c.header('x-request-id', requestId);
    c.header('x-content-type-options', 'nosniff');
    c.header('x-frame-options', 'DENY');
    c.header('referrer-policy', 'strict-origin-when-cross-origin');
    logger.info('http_request', {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
    });
  });

  app.use('*', attachIpHash);

  // Strict origin-checked CORS
  app.use('*', async (c, next) => {
    const allowedRaw = c.env?.CORS_ALLOWED_ORIGINS ?? '';
    const allowedList = allowedRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const corsMiddleware = cors({
      origin: (origin) => {
        if (!origin) return origin;
        if (allowedList.includes(origin)) return origin;
        if (c.env?.APP_ENV === 'development' || c.env?.APP_ENV === 'test') {
          if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
            return origin;
          }
        }
        return '';
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Admin-Bootstrap-Secret'],
      exposeHeaders: ['X-Request-Id', 'Deprecation', 'X-Anodos-Notice'],
      maxAge: 600,
    });
    return corsMiddleware(c, next);
  });

  // Global sanitized error handler
  app.onError((err, c) => {
    const requestId = c.get('requestId');
    const sanitized = sanitizeErrorResponse(err);
    if (!(err instanceof AppError) || sanitized.status >= 500) {
      logger.error('unhandled_error', {
        requestId,
        path: c.req.path,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return c.json(
      {
        ...sanitized.body,
        requestId,
      },
      sanitized.status as 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503,
    );
  });

  // 404 handler
  app.notFound((c) => {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `Route ${c.req.method} ${c.req.path} not found`,
        },
        requestId: c.get('requestId'),
      },
      404,
    );
  });

  // Health & DB readiness check
  const healthHandler = async (c: { env: Env; json: (body: unknown, status?: 200 | 503) => Response }) => {
    const startedAt = Date.now();
    try {
      const dbCheck = await c.env.DB.prepare('SELECT COUNT(*) as achievementCount FROM achievements').first<{
        achievementCount: number;
      }>();
      const catalogCheck = await c.env.DB.prepare('SELECT COUNT(*) as catalogCount FROM cf_problem_catalog').first<{
        catalogCount: number;
      }>();
      return c.json({
        status: 'ok',
        service: 'anodos-api',
        version: '2.0.0',
        architecture: 'local-first-thin-multiplayer',
        deprecatedRoutes: ['/api/v1/training/*'],
        environment: c.env.APP_ENV ?? 'development',
        database: {
          connected: true,
          seededAchievements: dbCheck?.achievementCount ?? 0,
          cachedCatalogProblems: catalogCheck?.catalogCount ?? 0,
        },
        oidcConfigured: Boolean(c.env.CF_OIDC_CLIENT_ID && c.env.CF_OIDC_CLIENT_SECRET),
        aiCoachConfigured: Boolean(c.env.AI_COACH_API_URL && c.env.AI_COACH_API_KEY),
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      logger.error('health_check_failed', { error: err instanceof Error ? err.message : String(err) });
      return c.json(
        {
          status: 'degraded',
          service: 'anodos-api',
          database: { connected: false },
          timestamp: new Date().toISOString(),
        },
        503,
      );
    }
  };

  app.get('/health', healthHandler);
  app.get('/api/v1/health', healthHandler);

  // Per-IP D1 rate limiting & abuse protection (uses strictly hashed client IP)
  app.use('/api/v1/auth/*', createRateLimitMiddleware({ scope: 'auth', limit: 25, windowMs: 60_000 }));
  app.use('/api/v1/admin/*', createRateLimitMiddleware({ scope: 'admin', limit: 40, windowMs: 60_000 }));
  app.use('/api/v1/cf/profile/:handle/sync', createRateLimitMiddleware({ scope: 'cf_sync', limit: 6, windowMs: 60_000 }));
  app.use('/api/v1/reports', createRateLimitMiddleware({ scope: 'reports', limit: 10, windowMs: 300_000 }));
  app.use('/api/v1/*', createRateLimitMiddleware({ scope: 'api', limit: 120, windowMs: 60_000 }));

  // Public Codeforces integration routes
  app.route('/api/v1/cf', createCfRoutes(options.getCfClient));

  // OIDC Auth, Sessions, Preferences & Privacy routes
  app.route('/api/v1/auth', createAuthRoutes({ oidcFetchFn: options.oidcFetchFn }));

  // Core Analytics, Dashboard, Calendar & Public Profile routes
  app.route('/api/v1/analytics', createAnalyticsRoutes(options.getCfClient));

  // Smart Coach, Training Plans, Saved Problems & Practice Sessions routes
  app.route('/api/v1/training', createTrainingRoutes(options.getCfClient));

  // Friends, Squads & Multi-Factor Ascent Index Leaderboards
  app.route('/api/v1/social', createSocialRoutes());

  // Server-Authoritative Arena 1v1 Challenges
  app.route('/api/v1/arena', createArenaRoutes(options.getCfClient));

  // Achievements, Notifications, Abuse Reports & RBAC Admin Operations
  app.route('/api/v1/achievements', createAchievementRoutes(options.getCfClient));
  app.route('/api/v1', createNotificationAndReportRoutes());
  app.route('/api/v1/admin', createAdminRoutes(options.getCfClient));

  return app;
}
