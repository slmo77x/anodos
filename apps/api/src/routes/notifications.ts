import { Hono } from 'hono';
import { AppError } from '@anodos/shared';
import { createAbuseReportSchema } from '@anodos/validation';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { generateUuid } from '../lib/crypto.js';

export function createNotificationAndReportRoutes() {
  const router = new Hono<AuthMiddlewareEnv>();

  router.get('/notifications', requireAuth, async (c) => {
    const user = c.get('user')!;
    const [{ results }, unreadRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, type, title, body, data_json, read_at, created_at
         FROM notifications
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`,
      )
        .bind(user.id)
        .all<Record<string, unknown>>(),
      c.env.DB.prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND read_at IS NULL')
        .bind(user.id)
        .first<{ c: number }>(),
    ]);

    return c.json({
      unreadCount: unreadRow?.c ?? 0,
      items: (results ?? []).map((n) => {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(String(n.data_json ?? '{}')) as Record<string, unknown>;
        } catch {
          // ignore
        }
        return {
          id: String(n.id),
          type: String(n.type),
          title: String(n.title),
          body: String(n.body),
          data,
          isRead: Boolean(n.read_at),
          readAt: (n.read_at as string | null) ?? null,
          createdAt: String(n.created_at),
        };
      }),
    });
  });

  router.post('/notifications/:id/read', requireAuth, async (c) => {
    const user = c.get('user')!;
    await c.env.DB.prepare(
      `UPDATE notifications SET read_at = COALESCE(read_at, datetime('now')) WHERE id = ? AND user_id = ?`,
    )
      .bind(c.req.param('id'), user.id)
      .run();
    return c.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, async (c) => {
    const user = c.get('user')!;
    await c.env.DB.prepare(
      `UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`,
    )
      .bind(user.id)
      .run();
    return c.json({ ok: true });
  });

  // Abuse Report Submission (reviewed exclusively by RBAC moderators/admins)
  router.post('/reports', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createAbuseReportSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid report payload', 400);
    }

    const reportId = generateUuid();
    await c.env.DB.prepare(
      `INSERT INTO abuse_reports (id, reporter_id, target_type, target_id, reason, details, status)
       VALUES (?, ?, ?, ?, ?, ?, 'open')`,
    )
      .bind(reportId, user.id, parsed.data.targetType, parsed.data.targetId, parsed.data.reason, parsed.data.details)
      .run();

    return c.json({ id: reportId, status: 'open' }, 201);
  });

  return router;
}
