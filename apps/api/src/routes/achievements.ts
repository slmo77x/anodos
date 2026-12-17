import { Hono } from 'hono';
import { AppError, normalizeHandle } from '@anodos/shared';
import { cfHandleSchema } from '@anodos/validation';
import type { CodeforcesClient } from '@anodos/codeforces';
import { computeCalendarAnalytics, evaluateAllAchievements } from '@anodos/analytics';
import type { Env } from '../env.js';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { generateUuid } from '../lib/crypto.js';
import { syncCodeforcesHandle } from '../services/cf-sync.js';
import { getUserPreferences } from '../services/auth.js';

export function createAchievementRoutes(getCfClient?: (env: Env) => CodeforcesClient) {
  const router = new Hono<AuthMiddlewareEnv>();

  router.get('/', optionalAuth, async (c) => {
    const authUser = c.get('user');
    const queryHandle = c.req.query('handle');
    const handle = authUser?.handle ?? queryHandle;
    if (!handle) {
      throw new AppError('VALIDATION_ERROR', 'Provide ?handle= or authenticate to evaluate achievements.', 400);
    }
    const parsed = cfHandleSchema.safeParse(handle);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid handle.', 400);

    const synced = await syncCodeforcesHandle(c.env.DB, c.env, parsed.data, {
      cfClient: getCfClient?.(c.env),
    });

    const prefs = authUser ? await getUserPreferences(c.env.DB, authUser.id) : null;
    const cal = computeCalendarAnalytics({
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      ratingHistory: synced.ratingHistory,
      timezone: prefs?.timezone ?? c.req.query('tz') ?? 'UTC',
    });

    let friendsCount = 0;
    let arenaWinsCount = 0;
    if (authUser && authUser.handleLower === normalizeHandle(synced.profile.handle)) {
      const [frRow, winRow] = await Promise.all([
        c.env.DB.prepare('SELECT COUNT(*) as c FROM friendships WHERE user_a_id = ? OR user_b_id = ?')
          .bind(authUser.id, authUser.id)
          .first<{ c: number }>(),
        c.env.DB.prepare(`SELECT COUNT(*) as c FROM challenges WHERE status = 'completed' AND winner_user_id = ?`)
          .bind(authUser.id)
          .first<{ c: number }>(),
      ]);
      friendsCount = frRow?.c ?? 0;
      arenaWinsCount = winRow?.c ?? 0;
    }

    const evaluated = evaluateAllAchievements({
      solvedProblems: synced.solvedProblems,
      ratingHistory: synced.ratingHistory,
      calendar: cal,
      friendsCount,
      arenaWinsCount,
    });
    const evalMap = new Map(evaluated.map((e) => [e.code, e]));

    const { results: catalogRows } = await c.env.DB.prepare(
      'SELECT * FROM achievements ORDER BY sort_order ASC',
    ).all<Record<string, unknown>>();

    const newlyUnlockedCodes: string[] = [];
    const existingMap = new Map<string, { unlockedAt: string | null; isFeatured: boolean }>();

    if (authUser && authUser.handleLower === normalizeHandle(synced.profile.handle)) {
      const { results: userRows } = await c.env.DB.prepare(
        'SELECT achievement_code, unlocked_at, is_featured FROM user_achievements WHERE user_id = ?',
      )
        .bind(authUser.id)
        .all<Record<string, unknown>>();

      for (const ur of userRows ?? []) {
        existingMap.set(String(ur.achievement_code), {
          unlockedAt: (ur.unlocked_at as string | null) ?? null,
          isFeatured: Number(ur.is_featured ?? 0) === 1,
        });
      }

      // Persist idempotently: never double-grant non-repeatable achievements!
      const stmts = [];
      const notifStmts = [];
      for (const cat of catalogRows ?? []) {
        const code = String(cat.code);
        const ev = evalMap.get(code);
        if (!ev) continue;
        const prev = existingMap.get(code);
        const wasUnlocked = Boolean(prev?.unlockedAt);
        const nowUnlocked = wasUnlocked || ev.unlocked;
        const unlockNow = !wasUnlocked && ev.unlocked;

        if (unlockNow) {
          newlyUnlockedCodes.push(code);
          if (prefs?.notifyAchievements !== false) {
            notifStmts.push(
              c.env.DB.prepare(
                `INSERT INTO notifications (id, user_id, type, title, body, data_json)
                 VALUES (?, ?, 'achievement_unlock', ?, ?, ?)`,
              ).bind(
                generateUuid(),
                authUser.id,
                `Achievement Unlocked: ${String(cat.title_en)}`,
                String(cat.description_en),
                JSON.stringify({ code, tier: String(cat.tier) }),
              ),
            );
          }
        }

        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO user_achievements (id, user_id, achievement_code, progress_value, target_value, unlocked_at)
             VALUES (?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)
             ON CONFLICT(user_id, achievement_code) DO UPDATE SET
               progress_value = excluded.progress_value,
               target_value = excluded.target_value,
               unlocked_at = COALESCE(user_achievements.unlocked_at, excluded.unlocked_at),
               updated_at = datetime('now')`,
          ).bind(generateUuid(), authUser.id, code, ev.progressValue, ev.targetValue, nowUnlocked ? 1 : 0),
        );
      }

      if (stmts.length > 0) await c.env.DB.batch(stmts);
      if (notifStmts.length > 0) await c.env.DB.batch(notifStmts);

      // Reload canonical unlock timestamps
      const { results: refreshed } = await c.env.DB.prepare(
        'SELECT achievement_code, unlocked_at, is_featured FROM user_achievements WHERE user_id = ?',
      )
        .bind(authUser.id)
        .all<Record<string, unknown>>();
      existingMap.clear();
      for (const ur of refreshed ?? []) {
        existingMap.set(String(ur.achievement_code), {
          unlockedAt: (ur.unlocked_at as string | null) ?? null,
          isFeatured: Number(ur.is_featured ?? 0) === 1,
        });
      }
    }

    const items = (catalogRows ?? []).map((cat) => {
      const code = String(cat.code);
      const ev = evalMap.get(code) ?? { progressValue: 0, targetValue: Number(cat.threshold), progressPct: 0, unlocked: false };
      const persisted = existingMap.get(code);
      const unlocked = Boolean(persisted?.unlockedAt) || ev.unlocked;
      return {
        code,
        category: String(cat.category),
        titleEn: String(cat.title_en),
        titleAr: String(cat.title_ar),
        descriptionEn: String(cat.description_en),
        descriptionAr: String(cat.description_ar),
        tier: String(cat.tier) as 'bronze' | 'silver' | 'gold' | 'obsidian',
        iconKey: String(cat.icon_key),
        threshold: Number(cat.threshold),
        progressValue: ev.progressValue,
        targetValue: ev.targetValue,
        progressPct: unlocked ? 100 : ev.progressPct,
        unlocked,
        unlockedAt: persisted?.unlockedAt ?? null,
        isFeatured: persisted?.isFeatured ?? false,
      };
    });

    return c.json({
      handle: synced.profile.handle,
      unlockedCount: items.filter((i) => i.unlocked).length,
      totalCount: items.length,
      newlyUnlockedCodes,
      items,
    });
  });

  // Toggle Featured Badge Pin (max 4 pinned unlocked badges)
  router.patch('/:code/feature', requireAuth, async (c) => {
    const user = c.get('user')!;
    const code = c.req.param('code');
    const row = await c.env.DB.prepare(
      'SELECT unlocked_at, is_featured FROM user_achievements WHERE user_id = ? AND achievement_code = ?',
    )
      .bind(user.id, code)
      .first<{ unlocked_at: string | null; is_featured: number }>();

    if (!row || !row.unlocked_at) {
      throw new AppError('FORBIDDEN', 'Only unlocked achievements can be featured.', 403);
    }

    const nextFeatured = row.is_featured === 1 ? 0 : 1;
    if (nextFeatured === 1) {
      const countRow = await c.env.DB.prepare(
        'SELECT COUNT(*) as c FROM user_achievements WHERE user_id = ? AND is_featured = 1',
      )
        .bind(user.id)
        .first<{ c: number }>();
      if ((countRow?.c ?? 0) >= 4) {
        throw new AppError('CONFLICT', 'You can feature up to 4 achievements at once.', 409);
      }
    }

    await c.env.DB.prepare(
      `UPDATE user_achievements SET is_featured = ?, updated_at = datetime('now') WHERE user_id = ? AND achievement_code = ?`,
    )
      .bind(nextFeatured, user.id, code)
      .run();

    return c.json({ ok: true, code, isFeatured: nextFeatured === 1 });
  });

  return router;
}
