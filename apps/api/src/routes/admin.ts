import { Hono } from 'hono';
import { AppError } from '@anodos/shared';
import {
  adminResolveReportSchema,
  adminServiceConfigSchema,
  adminUpdateUserSchema,
} from '@anodos/validation';
import type { CodeforcesClient } from '@anodos/codeforces';
import type { Env } from '../env.js';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { writeAuditLog } from '../services/auth.js';
import { syncProblemCatalog } from '../services/cf-sync.js';

/**
 * ANODOS Operations & Administration API.
 * Strictly isolated under /api/v1/admin/* with backend RBAC enforcement (`admin` / `moderator`).
 * Never exposed to standard mobile users.
 */
export function createAdminRoutes(getCfClient?: (env: Env) => CodeforcesClient) {
  const router = new Hono<AuthMiddlewareEnv>();

  // Enforce authenticated admin/moderator RBAC on EVERY route in this router
  router.use('*', requireAuth, requireRole(['admin', 'moderator']));

  // System Health & Operational Telemetry Overview
  router.get('/overview', async (c) => {
    const [usersRow, activeChRow, openReportsRow, failedJobsRow, catalogRow, rateGateRow] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) as total, SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) as suspended FROM users`).first<Record<string, unknown>>(),
      c.env.DB.prepare(`SELECT COUNT(*) as c FROM challenges WHERE status IN ('pending', 'active')`).first<{ c: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) as c FROM abuse_reports WHERE status IN ('open', 'reviewing')`).first<{ c: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) as c FROM sync_jobs WHERE status = 'failed'`).first<{ c: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) as c FROM cf_problem_catalog`).first<{ c: number }>(),
      c.env.DB.prepare(`SELECT next_allowed_at_ms, updated_at FROM cf_rate_limit_state WHERE id = 1`).first<Record<string, unknown>>(),
    ]);

    return c.json({
      service: 'anodos-admin-ops',
      environment: c.env.APP_ENV,
      oidcConfigured: Boolean(c.env.CF_OIDC_CLIENT_ID && c.env.CF_OIDC_CLIENT_SECRET),
      aiCoachConfigured: Boolean(c.env.AI_COACH_API_URL && c.env.AI_COACH_API_KEY),
      metrics: {
        totalUsers: Number(usersRow?.total ?? 0),
        suspendedUsers: Number(usersRow?.suspended ?? 0),
        activeChallenges: activeChRow?.c ?? 0,
        openAbuseReports: openReportsRow?.c ?? 0,
        failedSyncJobs: failedJobsRow?.c ?? 0,
        cachedCatalogProblems: catalogRow?.c ?? 0,
      },
      cfRateLimiter: {
        nextAllowedAtMs: Number(rateGateRow?.next_allowed_at_ms ?? 0),
        updatedAt: (rateGateRow?.updated_at as string | null) ?? null,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Sync Jobs Telemetry & Failed Jobs Monitor
  router.get('/sync-jobs', async (c) => {
    const status = c.req.query('status');
    const stmt = status
      ? c.env.DB.prepare('SELECT * FROM sync_jobs WHERE status = ? ORDER BY created_at DESC LIMIT 100').bind(status)
      : c.env.DB.prepare('SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT 100');
    const { results } = await stmt.all<Record<string, unknown>>();
    return c.json({ items: results ?? [] });
  });

  // Manual Admin Trigger: Refresh Problemset Catalog
  router.post('/sync-jobs/catalog', requireRole(['admin']), async (c) => {
    const actor = c.get('user')!;
    const result = await syncProblemCatalog(c.env.DB, c.env, {
      force: true,
      cfClient: getCfClient?.(c.env),
    });
    await writeAuditLog(c.env.DB, {
      actorUserId: actor.id,
      action: 'admin.catalog_sync_triggered',
      resourceType: 'sync_job',
      ipHash: c.get('ipHash'),
      metadata: result,
    });
    return c.json(result);
  });

  // User Management
  router.get('/users', async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const stmt = q
      ? c.env.DB.prepare(
          `SELECT u.id, u.handle, u.display_name, u.role, u.status, u.is_cf_verified, u.created_at, cf.rating, cf.rank
           FROM users u LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
           WHERE u.handle_lower LIKE ? OR LOWER(u.display_name) LIKE ?
           ORDER BY u.created_at DESC LIMIT 100`,
        ).bind(`%${q}%`, `%${q}%`)
      : c.env.DB.prepare(
          `SELECT u.id, u.handle, u.display_name, u.role, u.status, u.is_cf_verified, u.created_at, cf.rating, cf.rank
           FROM users u LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
           ORDER BY u.created_at DESC LIMIT 100`,
        );
    const { results } = await stmt.all<Record<string, unknown>>();
    return c.json({ items: results ?? [] });
  });

  router.patch('/users/:id', async (c) => {
    const actor = c.get('user')!;
    const targetId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = adminUpdateUserSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid admin user update', 400);
    }

    // Role elevation strictly requires full 'admin' role (not moderator)
    if (parsed.data.role !== undefined && actor.role !== 'admin') {
      throw new AppError('FORBIDDEN', 'Only administrators can change user roles.', 403);
    }
    if (targetId === actor.id && parsed.data.status === 'suspended') {
      throw new AppError('VALIDATION_ERROR', 'Administrators cannot suspend themselves.', 400);
    }

    const stmts = [
      c.env.DB.prepare(
        `UPDATE users
         SET status = COALESCE(?, status),
             role = COALESCE(?, role),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).bind(parsed.data.status ?? null, parsed.data.role ?? null, targetId),
    ];

    // Immediately revoke all active sessions if user is suspended
    if (parsed.data.status === 'suspended') {
      stmts.push(
        c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).bind(
          targetId,
        ),
      );
    }

    await c.env.DB.batch(stmts);
    await writeAuditLog(c.env.DB, {
      actorUserId: actor.id,
      action: 'admin.user_updated',
      resourceType: 'user',
      resourceId: targetId,
      ipHash: c.get('ipHash'),
      metadata: parsed.data,
    });

    return c.json({ ok: true, userId: targetId, changes: parsed.data });
  });

  // Challenge Moderation
  router.get('/challenges', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, creator_id, status, difficulty_min, difficulty_max, problem_count, duration_minutes,
              started_at, ends_at, winner_user_id, is_draw, created_at
       FROM challenges ORDER BY created_at DESC LIMIT 100`,
    ).all<Record<string, unknown>>();
    return c.json({ items: results ?? [] });
  });

  router.post('/challenges/:id/cancel', async (c) => {
    const actor = c.get('user')!;
    const challengeId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };

    const res = await c.env.DB.prepare(
      `UPDATE challenges SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`,
    )
      .bind(challengeId)
      .run();
    if ((res.meta?.changes ?? 0) === 0) throw new AppError('NOT_FOUND', 'Challenge not found.', 404);

    await writeAuditLog(c.env.DB, {
      actorUserId: actor.id,
      action: 'admin.challenge_cancelled',
      resourceType: 'challenge',
      resourceId: challengeId,
      ipHash: c.get('ipHash'),
      metadata: { reason: body.reason ?? 'Moderator intervention' },
    });

    return c.json({ ok: true, challengeId, status: 'cancelled' });
  });

  // Abuse Reports Moderation
  router.get('/reports', async (c) => {
    const status = c.req.query('status');
    const stmt = status
      ? c.env.DB.prepare(
          `SELECT ar.*, u.handle as reporter_handle
           FROM abuse_reports ar JOIN users u ON u.id = ar.reporter_id
           WHERE ar.status = ? ORDER BY ar.created_at DESC LIMIT 100`,
        ).bind(status)
      : c.env.DB.prepare(
          `SELECT ar.*, u.handle as reporter_handle
           FROM abuse_reports ar JOIN users u ON u.id = ar.reporter_id
           ORDER BY ar.created_at DESC LIMIT 100`,
        );
    const { results } = await stmt.all<Record<string, unknown>>();
    return c.json({ items: results ?? [] });
  });

  router.patch('/reports/:id', async (c) => {
    const actor = c.get('user')!;
    const reportId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = adminResolveReportSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid report update', 400);
    }

    const res = await c.env.DB.prepare(
      `UPDATE abuse_reports
       SET status = ?, resolved_by = ?, resolution_note = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
      .bind(parsed.data.status, actor.id, parsed.data.resolutionNote, reportId)
      .run();
    if ((res.meta?.changes ?? 0) === 0) throw new AppError('NOT_FOUND', 'Abuse report not found.', 404);

    await writeAuditLog(c.env.DB, {
      actorUserId: actor.id,
      action: 'admin.report_updated',
      resourceType: 'abuse_report',
      resourceId: reportId,
      ipHash: c.get('ipHash'),
      metadata: parsed.data,
    });

    return c.json({ ok: true, reportId, status: parsed.data.status });
  });

  // Audit Logs
  router.get('/audit-logs', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT al.*, u.handle as actor_handle
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_user_id
       ORDER BY al.created_at DESC
       LIMIT 150`,
    ).all<Record<string, unknown>>();
    return c.json({ items: results ?? [] });
  });

  // Service Configuration (Admin-only write)
  router.get('/config', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT key, value_json, updated_at FROM service_config ORDER BY key ASC').all<Record<string, unknown>>();
    return c.json({
      items: (results ?? []).map((r) => ({
        key: String(r.key),
        value: (() => {
          try {
            return JSON.parse(String(r.value_json));
          } catch {
            return r.value_json;
          }
        })(),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  router.put('/config', requireRole(['admin']), async (c) => {
    const actor = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = adminServiceConfigSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid config entry', 400);
    }

    await c.env.DB.prepare(
      `INSERT INTO service_config (key, value_json, updated_by, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = datetime('now')`,
    )
      .bind(parsed.data.key, JSON.stringify(parsed.data.value), actor.id)
      .run();

    await writeAuditLog(c.env.DB, {
      actorUserId: actor.id,
      action: 'admin.service_config_updated',
      resourceType: 'service_config',
      resourceId: parsed.data.key,
      ipHash: c.get('ipHash'),
      metadata: { value: parsed.data.value },
    });

    return c.json({ ok: true, key: parsed.data.key, value: parsed.data.value });
  });

  return router;
}
