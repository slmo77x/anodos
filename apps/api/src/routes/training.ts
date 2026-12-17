import { Hono } from 'hono';
import {
  AppError,
  buildCodeforcesProblemUrl,
  parseProblemKey,
  type CatalogProblem,
} from '@anodos/shared';
import {
  cfHandleSchema,
  saveProblemSchema,
  startPracticeSessionSchema,
  trainingGoalSchema,
  updatePracticeSessionSchema,
} from '@anodos/validation';
import type { CodeforcesClient } from '@anodos/codeforces';
import {
  computeCalendarAnalytics,
  computeProblemAnalytics,
  computeTopicAnalytics,
} from '@anodos/analytics';
import {
  computeRecommendations,
  computeTimerSnapshot,
  endSessionTimer,
  generateGroundedCoachInsight,
  generateWeeklyTrainingPlan,
  pauseSessionTimer,
  reconcilePlanItemsWithSolves,
  resumeSessionTimer,
  type SessionTimerState,
  type TrainingGoalConfig,
} from '@anodos/training';
import type { Env } from '../env.js';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { generateUuid } from '../lib/crypto.js';
import {
  getCachedSolvedProblems,
  safeJsonArray,
  syncCodeforcesHandle,
  syncProblemCatalog,
} from '../services/cf-sync.js';
import { getUserPreferences } from '../services/auth.js';

export function createTrainingRoutes(getCfClient?: (env: Env) => CodeforcesClient) {
  const router = new Hono<AuthMiddlewareEnv>();

  // Phase R5 (Non-Destructive Thin Backend Policy):
  // Personal goals, weekly plans, bookmarks, and practice sessions now run 100% locally in SQLite
  // in ANODOS v2.0. These legacy cloud endpoints remain temporarily active for backwards
  // compatibility and data migration, with no D1 tables or rows deleted.
  router.use('*', async (c, next) => {
    await next();
    c.header('Deprecation', 'true');
    c.header(
      'X-Anodos-Notice',
      'ANODOS v2.0 runs personal training locally in SQLite. Cloud /api/v1/training/* routes are deprecated and retained temporarily without deleting D1 data.',
    );
  });

  async function ensureCatalog(db: Env['DB'], env: Env): Promise<CatalogProblem[]> {
    const countRow = await db.prepare('SELECT COUNT(*) as c FROM cf_problem_catalog').first<{ c: number }>();
    if ((countRow?.c ?? 0) === 0) {
      await syncProblemCatalog(db, env, { cfClient: getCfClient?.(env) });
    }
    const { results } = await db
      .prepare(
        `SELECT problem_key, contest_id, problem_index, name, rating, tags_json, solved_count
         FROM cf_problem_catalog
         WHERE rating IS NOT NULL
         ORDER BY contest_id DESC
         LIMIT 1500`,
      )
      .all<Record<string, unknown>>();

    return (results ?? []).map((r) => ({
      problemKey: String(r.problem_key),
      contestId: Number(r.contest_id),
      problemIndex: String(r.problem_index),
      name: String(r.name),
      rating: typeof r.rating === 'number' ? r.rating : null,
      tags: safeJsonArray(r.tags_json),
      solvedCount: Number(r.solved_count ?? 0),
    }));
  }

  async function getActiveGoal(db: Env['DB'], userId: string): Promise<(TrainingGoalConfig & { id: string }) | null> {
    const row = await db
      .prepare('SELECT * FROM training_goals WHERE user_id = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1')
      .bind(userId)
      .first<Record<string, unknown>>();
    if (!row) return null;
    let trainingDays: number[] = [1, 2, 3, 4, 5];
    try {
      const parsed = JSON.parse(String(row.training_days_json));
      if (Array.isArray(parsed)) trainingDays = parsed.map(Number);
    } catch {
      // default
    }
    return {
      id: String(row.id),
      targetRating: Number(row.target_rating),
      dailyMinutes: Number(row.daily_minutes),
      trainingDays,
      weakTopics: safeJsonArray(row.weak_topics_json),
      preferredMinRating: Number(row.preferred_min_rating),
      preferredMaxRating: Number(row.preferred_max_rating),
      contestPrepGoal: String(row.contest_prep_goal ?? ''),
      weeklySolveTarget: Number(row.weekly_solve_target ?? 10),
    };
  }

  // Smart Recommendations (Authenticated user OR guest ?handle=...)
  router.get('/recommendations', optionalAuth, async (c) => {
    const authUser = c.get('user');
    const queryHandle = c.req.query('handle');
    const handle = authUser?.handle ?? queryHandle;
    if (!handle) {
      throw new AppError('VALIDATION_ERROR', 'Provide ?handle= or authenticate to get recommendations.', 400);
    }
    const validHandle = cfHandleSchema.safeParse(handle);
    if (!validHandle.success) {
      throw new AppError('VALIDATION_ERROR', 'Invalid handle.', 400);
    }

    const synced = await syncCodeforcesHandle(c.env.DB, c.env, validHandle.data, {
      cfClient: getCfClient?.(c.env),
    });
    const catalog = await ensureCatalog(c.env.DB, c.env);

    let goal: TrainingGoalConfig | null = null;
    const prevRecommended = new Set<string>();
    if (authUser) {
      goal = await getActiveGoal(c.env.DB, authUser.id);
      const { results } = await c.env.DB.prepare(
        `SELECT problem_key FROM recommendations WHERE user_id = ? AND status = 'dismissed'`,
      )
        .bind(authUser.id)
        .all<{ problem_key: string }>();
      for (const r of results ?? []) prevRecommended.add(r.problem_key);
    }

    const limit = Math.min(30, Math.max(1, Number(c.req.query('limit') ?? '12')));
    const items = computeRecommendations({
      userRating: synced.profile.rating,
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      catalog,
      goal,
      previouslyRecommendedKeys: prevRecommended,
      limit,
    });

    // Persist active recommendations snapshot for authenticated users
    if (authUser && items.length > 0) {
      const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
      await c.env.DB.prepare(`DELETE FROM recommendations WHERE user_id = ? AND status = 'active'`)
        .bind(authUser.id)
        .run();
      await c.env.DB.batch(
        items.slice(0, 12).map((rec) =>
          c.env.DB.prepare(
            `INSERT INTO recommendations (id, user_id, problem_key, problem_name, problem_rating, tags_json, score, reason_code, reason_text, topic_focus, status, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
          ).bind(
            generateUuid(),
            authUser.id,
            rec.problemKey,
            rec.name,
            rec.rating,
            JSON.stringify(rec.tags),
            rec.score,
            rec.reasonCode,
            rec.reasonText,
            rec.topicFocus,
            expiresAt,
          ),
        ),
      );
    }

    return c.json({
      handle: synced.profile.handle,
      items,
      freshness: synced.freshness,
    });
  });

  // Grounded Coach Insight (Deterministic + Optional Server-Side AI Narrative)
  router.get('/coach-insight', optionalAuth, async (c) => {
    const authUser = c.get('user');
    const handle = authUser?.handle ?? c.req.query('handle');
    if (!handle) throw new AppError('VALIDATION_ERROR', 'Handle is required.', 400);

    const synced = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      cfClient: getCfClient?.(c.env),
    });
    const prefs = authUser ? await getUserPreferences(c.env.DB, authUser.id) : null;
    const goal = authUser ? await getActiveGoal(c.env.DB, authUser.id) : null;

    const cal = computeCalendarAnalytics({
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      ratingHistory: synced.ratingHistory,
      timezone: prefs?.timezone ?? c.req.query('tz') ?? 'UTC',
    });
    const prob = computeProblemAnalytics(synced.solvedProblems, synced.submissions);
    const topics = computeTopicAnalytics(synced.solvedProblems, synced.submissions, synced.profile.rating);

    const insight = await generateGroundedCoachInsight({
      stats: {
        handle: synced.profile.handle,
        currentRating: synced.profile.rating,
        targetRating: goal?.targetRating ?? null,
        uniqueSolvedCount: prob.uniqueSolvedCount,
        currentStreak: cal.currentStreak,
        solvedThisWeek: cal.solvedThisWeek,
        weeklyGoalTarget: goal?.weeklySolveTarget ?? 10,
        avgSolvedDifficulty: prob.avgSolvedDifficulty,
        weakestTopics: topics.weakestCoreTopics.map((x) => x.tag),
        strongestTopics: topics.strongestTopics.map((x) => x.tag),
        upsolvedCount: prob.upsolvedCount,
      },
      apiUrl: c.env.AI_COACH_API_URL,
      apiKey: c.env.AI_COACH_API_KEY,
      model: c.env.AI_COACH_MODEL,
    });

    return c.json({ insight, freshness: synced.freshness });
  });

  // Training Goal CRUD
  router.get('/goal', requireAuth, async (c) => {
    const user = c.get('user')!;
    const goal = await getActiveGoal(c.env.DB, user.id);
    return c.json({ goal });
  });

  router.put('/goal', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = trainingGoalSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid training goal', 400);
    }

    const d = parsed.data;
    const goalId = generateUuid();
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE training_goals SET is_active = 0 WHERE user_id = ?').bind(user.id),
      c.env.DB.prepare(
        `INSERT INTO training_goals (
           id, user_id, target_rating, daily_minutes, training_days_json, weak_topics_json,
           preferred_min_rating, preferred_max_rating, contest_prep_goal, weekly_solve_target, is_active
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      ).bind(
        goalId,
        user.id,
        d.targetRating,
        d.dailyMinutes,
        JSON.stringify(d.trainingDays),
        JSON.stringify(d.weakTopics),
        d.preferredMinRating,
        d.preferredMaxRating,
        d.contestPrepGoal ?? '',
        d.weeklySolveTarget ?? 10,
      ),
    ]);

    const goal = await getActiveGoal(c.env.DB, user.id);
    return c.json({ goal }, 201);
  });

  async function loadAndReconcilePlan(db: Env['DB'], userId: string, handleLower: string) {
    const planRow = await db
      .prepare(`SELECT * FROM training_plans WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`)
      .bind(userId)
      .first<Record<string, unknown>>();
    if (!planRow) return null;

    const planId = String(planRow.id);
    const { results } = await db
      .prepare('SELECT * FROM training_plan_items WHERE plan_id = ? ORDER BY day_index ASC, id ASC')
      .bind(planId)
      .all<Record<string, unknown>>();

    const rawItems = (results ?? []).map((r) => {
      const parsedKey = parseProblemKey(String(r.problem_key));
      return {
        id: String(r.id),
        dayIndex: Number(r.day_index),
        scheduledDate: String(r.scheduled_date),
        problemKey: String(r.problem_key),
        problemName: String(r.problem_name),
        problemRating: typeof r.problem_rating === 'number' ? r.problem_rating : null,
        tags: safeJsonArray(r.tags_json),
        itemType: String(r.item_type),
        reason: String(r.reason),
        status: String(r.status),
        verifiedSubmissionId: typeof r.verified_submission_id === 'number' ? r.verified_submission_id : null,
        completedAt: (r.completed_at as string | null) ?? null,
        url: buildCodeforcesProblemUrl({ contestId: parsedKey.contestId, index: parsedKey.index }),
      };
    });

    const solvedProblems = await getCachedSolvedProblems(db, handleLower);
    const { updatedItems, newlyVerifiedKeys } = reconcilePlanItemsWithSolves(rawItems, solvedProblems);

    if (newlyVerifiedKeys.length > 0) {
      const updates = updatedItems
        .filter((it) => newlyVerifiedKeys.includes(it.problemKey))
        .map((it) =>
          db
            .prepare(
              `UPDATE training_plan_items
               SET status = 'completed', verified_submission_id = ?, completed_at = datetime('now')
               WHERE id = ?`,
            )
            .bind(it.verifiedSubmissionId, it.id),
        );
      await db.batch(updates);

      const completedCount = updatedItems.filter((i) => i.status === 'completed').length;
      const allDone = completedCount >= updatedItems.length && updatedItems.length > 0;
      await db
        .prepare(
          `UPDATE training_plans SET completed_items = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        .bind(completedCount, allDone ? 'completed' : 'active', planId)
        .run();

      if (allDone) {
        await db
          .prepare(
            `INSERT INTO notifications (id, user_id, type, title, body, data_json)
             VALUES (?, ?, 'goal_complete', 'Weekly Training Plan Completed', ?, ?)`,
          )
          .bind(
            generateUuid(),
            userId,
            `All ${updatedItems.length} curated problems in your weekly plan were verified via Codeforces!`,
            JSON.stringify({ planId }),
          )
          .run();
      }
    }

    const completedItems = updatedItems.filter((i) => i.status === 'completed').length;
    return {
      id: planId,
      weekStartDate: String(planRow.week_start_date),
      weekEndDate: String(planRow.week_end_date),
      status: completedItems >= updatedItems.length && updatedItems.length > 0 ? 'completed' : String(planRow.status),
      summaryNote: String(planRow.summary_note ?? ''),
      completedItems,
      totalItems: updatedItems.length,
      newlyVerifiedKeys,
      items: updatedItems,
    };
  }

  // Get Current Active Weekly Training Plan
  router.get('/plan', requireAuth, async (c) => {
    const user = c.get('user')!;
    const plan = await loadAndReconcilePlan(c.env.DB, user.id, user.handleLower);
    return c.json({ plan });
  });

  // Generate New Weekly Training Plan
  router.post('/plan/generate', requireAuth, async (c) => {
    const user = c.get('user')!;
    const synced = await syncCodeforcesHandle(c.env.DB, c.env, user.handle, {
      cfClient: getCfClient?.(c.env),
    });
    const catalog = await ensureCatalog(c.env.DB, c.env);
    const prefs = await getUserPreferences(c.env.DB, user.id);
    const goal = await getActiveGoal(c.env.DB, user.id);
    const base = synced.profile.rating || 1000;
    const generated = generateWeeklyTrainingPlan({
      userRating: synced.profile.rating,
      solvedProblems: synced.solvedProblems,
      submissions: synced.submissions,
      catalog,
      goal:goal ?? { dailyMinutes:60,trainingDays:[1,2,3,4,5],weakTopics:[],weeklySolveTarget:8,
        preferredMinRating:Math.max(800,Math.min(3200,base-100)),preferredMaxRating:Math.min(3500,base+200) },
      timezone: prefs.timezone,
    });

    const planId = generateUuid();
    await c.env.DB.prepare(`UPDATE training_plans SET status = 'archived' WHERE user_id = ? AND status = 'active'`)
      .bind(user.id)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO training_plans (id, user_id, goal_id, week_start_date, week_end_date, status, summary_note, completed_items, total_items)
       VALUES (?, ?, ?, ?, ?, 'active', ?, 0, ?)`,
    )
      .bind(
        planId,
        user.id,
        goal?.id ?? null,
        generated.weekStartDate,
        generated.weekEndDate,
        generated.summaryNote,
        generated.items.length,
      )
      .run();

    if (generated.items.length > 0) {
      await c.env.DB.batch(
        generated.items.map((item) =>
          c.env.DB.prepare(
            `INSERT INTO training_plan_items (
               id, plan_id, day_index, scheduled_date, problem_key, problem_name,
               problem_rating, tags_json, item_type, reason, status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          ).bind(
            generateUuid(),
            planId,
            item.dayIndex,
            item.scheduledDate,
            item.problemKey,
            item.problemName,
            item.problemRating,
            JSON.stringify(item.tags),
            item.itemType,
            item.reason,
          ),
        ),
      );
    }

    const plan = await loadAndReconcilePlan(c.env.DB, user.id, user.handleLower);
    return c.json({ plan }, 201);
  });

  // Trigger Codeforces Sync + Verify Plan Completions
  router.post('/plan/verify', requireAuth, async (c) => {
    const user = c.get('user')!;
    await syncCodeforcesHandle(c.env.DB, c.env, user.handle, {
      force: true,
      cfClient: getCfClient?.(c.env),
    });
    const plan = await loadAndReconcilePlan(c.env.DB, user.id, user.handleLower);
    return c.json({ plan });
  });

  // Saved / Bookmarked Problems
  router.get('/saved', requireAuth, async (c) => {
    const user = c.get('user')!;
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM saved_problems WHERE user_id = ? ORDER BY created_at DESC',
    )
      .bind(user.id)
      .all<Record<string, unknown>>();

    return c.json({
      items: (results ?? []).map((r) => {
        const pk = parseProblemKey(String(r.problem_key));
        return {
          problemKey: String(r.problem_key),
          problemName: String(r.problem_name),
          problemRating: typeof r.problem_rating === 'number' ? r.problem_rating : null,
          tags: safeJsonArray(r.tags_json),
          notes: String(r.notes ?? ''),
          createdAt: String(r.created_at),
          url: buildCodeforcesProblemUrl({ contestId: pk.contestId, index: pk.index }),
        };
      }),
    });
  });

  router.post('/saved', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = saveProblemSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid problem bookmark', 400);
    }
    const d = parsed.data;
    await c.env.DB.prepare(
      `INSERT INTO saved_problems (user_id, problem_key, problem_name, problem_rating, tags_json, notes)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, problem_key) DO UPDATE SET
         notes = excluded.notes,
         problem_name = excluded.problem_name,
         problem_rating = COALESCE(excluded.problem_rating, saved_problems.problem_rating)`,
    )
      .bind(user.id, d.problemKey, d.problemName, d.problemRating ?? null, JSON.stringify(d.tags), d.notes)
      .run();
    return c.json({ ok: true, problemKey: d.problemKey }, 201);
  });

  router.delete('/saved/:problemKey', requireAuth, async (c) => {
    const user = c.get('user')!;
    await c.env.DB.prepare('DELETE FROM saved_problems WHERE user_id = ? AND problem_key = ?')
      .bind(user.id, c.req.param('problemKey'))
      .run();
    return c.json({ ok: true });
  });

  // Practice Sessions (Background-Resilient Authoritative Timestamps)
  function mapSessionRow(row: Record<string, unknown>, nowMs = Date.now()) {
    const timerState: SessionTimerState = {
      status: String(row.status) as SessionTimerState['status'],
      startedAtMs: Number(row.started_at_ms),
      targetDurationSec: Number(row.target_duration_sec),
      pausedAtMs: typeof row.paused_at_ms === 'number' ? row.paused_at_ms : null,
      totalPausedMs: Number(row.total_paused_ms ?? 0),
      endedAtMs: typeof row.ended_at_ms === 'number' ? row.ended_at_ms : null,
    };
    const timer = computeTimerSnapshot(timerState, nowMs);
    const problemKeys = safeJsonArray(row.problem_queue_json);
    const solvedKeys = safeJsonArray(row.solved_keys_json);
    return {
      id: String(row.id),
      title: String(row.title),
      planId: (row.plan_id as string | null) ?? null,
      status: timerState.status,
      startedAtMs: timerState.startedAtMs,
      targetDurationSec: timerState.targetDurationSec,
      pausedAtMs: timerState.pausedAtMs,
      totalPausedMs: timerState.totalPausedMs,
      endedAtMs: timerState.endedAtMs,
      recordedDurationSec: timer.recordedDurationSec,
      timer,
      problemQueue: problemKeys.map((key) => {
        const pk = parseProblemKey(key);
        return {
          problemKey: key,
          solved: solvedKeys.includes(key),
          url: buildCodeforcesProblemUrl({ contestId: pk.contestId, index: pk.index }),
        };
      }),
      solvedKeys,
      notes: String(row.notes ?? ''),
      createdAt: String(row.created_at),
    };
  }

  router.get('/sessions', requireAuth, async (c) => {
    const user = c.get('user')!;
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM training_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
    )
      .bind(user.id)
      .all<Record<string, unknown>>();
    return c.json({ items: (results ?? []).map((r) => mapSessionRow(r)) });
  });

  router.post('/sessions', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = startPracticeSessionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid practice session', 400);
    }

    const sessionId = generateUuid();
    const nowMs = Date.now();
    const title = parsed.data.title ?? `Focus Session (${Math.round(parsed.data.targetDurationSec / 60)}m)`;

    await c.env.DB.prepare(
      `INSERT INTO training_sessions (
         id, user_id, plan_id, title, target_duration_sec, status,
         started_at_ms, total_paused_ms, problem_queue_json, solved_keys_json, notes
       ) VALUES (?, ?, ?, ?, ?, 'active', ?, 0, ?, '[]', '')`,
    )
      .bind(
        sessionId,
        user.id,
        parsed.data.planId ?? null,
        title,
        parsed.data.targetDurationSec,
        nowMs,
        JSON.stringify(parsed.data.problemKeys),
      )
      .run();

    const row = await c.env.DB.prepare('SELECT * FROM training_sessions WHERE id = ?').bind(sessionId).first<Record<string, unknown>>();
    return c.json({ session: mapSessionRow(row!, nowMs) }, 201);
  });

  router.get('/sessions/:id', requireAuth, async (c) => {
    const user = c.get('user')!;
    const row = await c.env.DB.prepare('SELECT * FROM training_sessions WHERE id = ? AND user_id = ?')
      .bind(c.req.param('id'), user.id)
      .first<Record<string, unknown>>();
    if (!row) throw new AppError('NOT_FOUND', 'Practice session not found.', 404);
    return c.json({ session: mapSessionRow(row) });
  });

  router.patch('/sessions/:id', requireAuth, async (c) => {
    const user = c.get('user')!;
    const sessionId = c.req.param('id');
    const row = await c.env.DB.prepare('SELECT * FROM training_sessions WHERE id = ? AND user_id = ?')
      .bind(sessionId, user.id)
      .first<Record<string, unknown>>();
    if (!row) throw new AppError('NOT_FOUND', 'Practice session not found.', 404);

    const body = await c.req.json().catch(() => null);
    const parsed = updatePracticeSessionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid session action', 400);
    }

    const nowMs = Date.now();
    let timerState: SessionTimerState = {
      status: String(row.status) as SessionTimerState['status'],
      startedAtMs: Number(row.started_at_ms),
      targetDurationSec: Number(row.target_duration_sec),
      pausedAtMs: typeof row.paused_at_ms === 'number' ? row.paused_at_ms : null,
      totalPausedMs: Number(row.total_paused_ms ?? 0),
      endedAtMs: typeof row.ended_at_ms === 'number' ? row.ended_at_ms : null,
    };

    let notes = String(row.notes ?? '');
    let solvedKeys = safeJsonArray(row.solved_keys_json);
    const problemQueue = safeJsonArray(row.problem_queue_json);

    if (parsed.data.notes !== undefined) {
      notes = parsed.data.notes;
    }

    if (parsed.data.action === 'pause') {
      timerState = pauseSessionTimer(timerState, nowMs);
    } else if (parsed.data.action === 'resume') {
      timerState = resumeSessionTimer(timerState, nowMs);
    } else if (parsed.data.action === 'end') {
      timerState = endSessionTimer(timerState, nowMs, 'completed');
    } else if (parsed.data.action === 'abandon') {
      timerState = endSessionTimer(timerState, nowMs, 'abandoned');
    } else if (parsed.data.action === 'sync') {
      const synced = await syncCodeforcesHandle(c.env.DB, c.env, user.handle, {
        force: true,
        cfClient: getCfClient?.(c.env),
      });
      const solvedSet = new Set(synced.solvedProblems.map((sp) => sp.problemKey));
      solvedKeys = problemQueue.filter((k) => solvedSet.has(k));
    }

    const snap = computeTimerSnapshot(timerState, nowMs);
    const summaryJson =
      timerState.status === 'completed' || timerState.status === 'abandoned'
        ? JSON.stringify({
            recordedDurationSec: snap.recordedDurationSec,
            solvedCount: solvedKeys.length,
            totalProblems: problemQueue.length,
          })
        : (row.summary_json as string | null) ?? null;

    await c.env.DB.prepare(
      `UPDATE training_sessions
       SET status = ?, paused_at_ms = ?, total_paused_ms = ?, ended_at_ms = ?,
           recorded_duration_sec = ?, solved_keys_json = ?, notes = ?, summary_json = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`,
    )
      .bind(
        timerState.status,
        timerState.pausedAtMs,
        timerState.totalPausedMs,
        timerState.endedAtMs,
        snap.recordedDurationSec,
        JSON.stringify(solvedKeys),
        notes,
        summaryJson,
        sessionId,
        user.id,
      )
      .run();

    const updated = await c.env.DB.prepare('SELECT * FROM training_sessions WHERE id = ?')
      .bind(sessionId)
      .first<Record<string, unknown>>();
    return c.json({ session: mapSessionRow(updated!, nowMs) });
  });

  return router;
}
