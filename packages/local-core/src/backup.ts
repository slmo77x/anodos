import { z } from 'zod';
import { AppError, normalizeHandle } from '@anodos/shared';
import { sha256HexSync } from './checksum.js';
import type { AnodosLocalRepository } from './repository.js';

export const BACKUP_SCHEMA_VERSION = 2;

const backupDataSchema = z.object({
  accounts: z.array(
    z.object({
      handleLower: z.string().min(1),
      handle: z.string().min(1),
      isPrimary: z.boolean(),
      addedAt: z.string(),
      lastOpenedAt: z.string(),
    }),
  ),
  preferences: z.object({
    activeHandle: z.string().nullable(),
    theme: z.enum(['dark', 'light', 'system']),
    locale: z.enum(['en', 'ar']),
    timezone: z.string().min(1),
    syncIntervalMinutes: z.number().int().min(1).max(1440),
    relayFallbackEnabled: z.boolean(),
    quietHoursStart: z.string().nullable(),
    quietHoursEnd: z.string().nullable(),
    notifyDailyReminder: z.boolean(),
    notifyAchievements: z.boolean(),
    mlEnabled: z.boolean(),
  }),
  trainingGoals: z.array(
    z.object({
      handleLower: z.string(),
      targetRating: z.number().int(),
      dailyMinutes: z.number().int(),
      trainingDays: z.array(z.number().int()),
      weakTopics: z.array(z.string()),
      preferredMinRating: z.number().int(),
      preferredMaxRating: z.number().int(),
      contestPrepGoal: z.string(),
      weeklySolveTarget: z.number().int(),
      updatedAt: z.string(),
    }),
  ),
  trainingPlans: z.array(
    z.object({
      id: z.string(),
      handleLower: z.string(),
      weekStartDate: z.string(),
      weekEndDate: z.string(),
      status: z.string(),
      summaryNote: z.string(),
      createdAt: z.string(),
      updatedAt: z.string(),
      items: z.array(
        z.object({
          id: z.string(),
          dayIndex: z.number().int(),
          scheduledDate: z.string(),
          problemKey: z.string(),
          problemName: z.string(),
          problemRating: z.number().int().nullable(),
          tags: z.array(z.string()),
          itemType: z.string(),
          reason: z.string(),
          status: z.string(),
          completedAt: z.string().nullable(),
        }),
      ),
    }),
  ),
  trainingSessions: z.array(
    z.object({
      id: z.string(),
      handleLower: z.string(),
      planId: z.string().nullable(),
      title: z.string(),
      status: z.string(),
      startedAtMs: z.number(),
      targetDurationSec: z.number().int(),
      pausedAtMs: z.number().nullable(),
      totalPausedMs: z.number(),
      endedAtMs: z.number().nullable(),
      problemQueueKeys: z.array(z.string()),
      solvedKeys: z.array(z.string()),
      notes: z.string(),
      updatedAt: z.string(),
    }),
  ),
  savedProblems: z.array(
    z.object({
      handleLower: z.string(),
      problemKey: z.string(),
      problemName: z.string(),
      problemRating: z.number().int().nullable(),
      tags: z.array(z.string()),
      notes: z.string(),
      savedAt: z.string(),
    }),
  ),
  userAchievements: z.array(
    z.object({
      handleLower: z.string(),
      achievementCode: z.string(),
      unlockedAt: z.string(),
      progressValue: z.number().int(),
      isFeatured: z.boolean(),
    }),
  ),
  mlTopicMastery: z.array(
    z.object({
      handleLower: z.string(),
      tag: z.string(),
      masteryRating: z.number(),
      uncertainty: z.number(),
      halfLifeDays: z.number(),
      attemptsCount: z.number().int(),
      solvedCount: z.number().int(),
      lastEventSec: z.number().int(),
      updatedAt: z.string(),
    }),
  ),
  mlFeedbackEvents: z.array(
    z.object({
      id: z.string(),
      handleLower: z.string(),
      problemKey: z.string(),
      problemRating: z.number().int().nullable(),
      tags: z.array(z.string()),
      eventType: z.string(),
      featureVector: z.array(z.number()),
      outcomeLabel: z.number().int().nullable(),
      createdAtSec: z.number().int(),
    }),
  ),
  picks: z.array(z.object({
    id:z.string(),handle:z.string(),problem:z.string(),shown:z.number().int(),rating:z.number().nullable(),
    difficulty:z.number(),tags:z.string().refine(s=>{try{return z.array(z.string()).safeParse(JSON.parse(s)).success}catch{return false}}),
    features:z.string(),model:z.string(),outcome:z.enum(['recommended','attempted','solved','unsolved','skipped','expired']),
    attempts:z.string().refine(s=>{try{return Array.isArray(JSON.parse(s))}catch{return false}}),
    feedback:z.enum(['easy','suitable','hard','dismissed']).nullable(),answered:z.number().nullable(),
  })).optional(),
  mlModelState: z.array(
    z.object({
      handleLower: z.string(),
      stage: z.enum(['ML-0', 'ML-1', 'ML-2']),
      weights: z.array(z.number()),
      bias: z.number(),
      alpha: z.number(),
      samplesTrained: z.number().int(),
      positiveSamples: z.number().int(),
      negativeSamples: z.number().int(),
      baselineLogLoss: z.number().nullable(),
      mlLogLoss: z.number().nullable(),
      baselineNdcg: z.number().nullable(),
      mlNdcg: z.number().nullable(),
      updatedAt: z.string(),
    }),
  ),
});

export const backupEnvelopeSchema = z.object({
  app: z.literal('ANODOS'),
  schemaVersion: z.literal(BACKUP_SCHEMA_VERSION),
  exportedAt: z.string(),
  checksumSha256: z.string().regex(/^[0-9a-f]{64}$/i),
  data: backupDataSchema,
});

export type AnodosLocalBackupEnvelope = z.infer<typeof backupEnvelopeSchema>;

function parseArr<T>(raw: unknown): T[] {
  if (typeof raw !== 'string') return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? (p as T[]) : [];
  } catch {
    return [];
  }
}

export async function exportLocalBackup(repo: AnodosLocalRepository): Promise<AnodosLocalBackupEnvelope> {
  await repo.init();
  const [
    accounts,
    preferences,
    goalRows,
    planRows,
    planItemRows,
    sessionRows,
    savedRows,
    achRows,
    masteryRows,
    feedbackRows,
    modelRows,
  ] = await Promise.all([
    repo.listAccounts(),
    repo.getPreferences(),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM training_goals'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM training_plans'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM training_plan_items'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM training_sessions'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM saved_problems'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM user_achievements'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM ml_topic_mastery'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM ml_feedback_events'),
    repo.sql.all<Record<string, unknown>>('SELECT * FROM ml_model_state'),
  ]);

  const itemsByPlan = new Map<string, AnodosLocalBackupEnvelope['data']['trainingPlans'][number]['items']>();
  for (const r of planItemRows) {
    const pid = String(r.plan_id);
    const list = itemsByPlan.get(pid) ?? [];
    list.push({
      id: String(r.id),
      dayIndex: Number(r.day_index),
      scheduledDate: String(r.scheduled_date),
      problemKey: String(r.problem_key),
      problemName: String(r.problem_name),
      problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseArr<string>(r.tags_json),
      itemType: String(r.item_type),
      reason: String(r.reason ?? ''),
      status: String(r.status),
      completedAt: (r.completed_at as string | null) ?? null,
    });
    itemsByPlan.set(pid, list);
  }

  const data: AnodosLocalBackupEnvelope['data'] = {
    accounts,
    preferences: {
      activeHandle: preferences.activeHandle,
      theme: preferences.theme,
      locale: preferences.locale,
      timezone: preferences.timezone,
      syncIntervalMinutes: preferences.syncIntervalMinutes,
      relayFallbackEnabled: preferences.relayFallbackEnabled,
      quietHoursStart: preferences.quietHoursStart,
      quietHoursEnd: preferences.quietHoursEnd,
      notifyDailyReminder: preferences.notifyDailyReminder,
      notifyAchievements: preferences.notifyAchievements,
      mlEnabled: preferences.mlEnabled,
    },
    trainingGoals: goalRows.map((r) => ({
      handleLower: String(r.handle_lower),
      targetRating: Number(r.target_rating),
      dailyMinutes: Number(r.daily_minutes),
      trainingDays: parseArr<number>(r.training_days_json),
      weakTopics: parseArr<string>(r.weak_topics_json),
      preferredMinRating: Number(r.preferred_min_rating),
      preferredMaxRating: Number(r.preferred_max_rating),
      contestPrepGoal: String(r.contest_prep_goal ?? ''),
      weeklySolveTarget: Number(r.weekly_solve_target ?? 10),
      updatedAt: String(r.updated_at),
    })),
    trainingPlans: planRows.map((r) => ({
      id: String(r.id),
      handleLower: String(r.handle_lower),
      weekStartDate: String(r.week_start_date),
      weekEndDate: String(r.week_end_date),
      status: String(r.status),
      summaryNote: String(r.summary_note ?? ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      items: itemsByPlan.get(String(r.id)) ?? [],
    })),
    trainingSessions: sessionRows.map((r) => ({
      id: String(r.id),
      handleLower: String(r.handle_lower),
      planId: (r.plan_id as string | null) ?? null,
      title: String(r.title),
      status: String(r.status),
      startedAtMs: Number(r.started_at_ms),
      targetDurationSec: Number(r.target_duration_sec),
      pausedAtMs: r.paused_at_ms !== null && r.paused_at_ms !== undefined ? Number(r.paused_at_ms) : null,
      totalPausedMs: Number(r.total_paused_ms ?? 0),
      endedAtMs: r.ended_at_ms !== null && r.ended_at_ms !== undefined ? Number(r.ended_at_ms) : null,
      problemQueueKeys: parseArr<string>(r.problem_queue_json),
      solvedKeys: parseArr<string>(r.solved_keys_json),
      notes: String(r.notes ?? ''),
      updatedAt: String(r.updated_at),
    })),
    savedProblems: savedRows.map((r) => ({
      handleLower: String(r.handle_lower),
      problemKey: String(r.problem_key),
      problemName: String(r.problem_name),
      problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseArr<string>(r.tags_json),
      notes: String(r.notes ?? ''),
      savedAt: String(r.saved_at),
    })),
    userAchievements: achRows.map((r) => ({
      handleLower: String(r.handle_lower),
      achievementCode: String(r.achievement_code),
      unlockedAt: String(r.unlocked_at),
      progressValue: Number(r.progress_value ?? 0),
      isFeatured: Number(r.is_featured ?? 0) === 1,
    })),
    mlTopicMastery: masteryRows.map((r) => ({
      handleLower: String(r.handle_lower),
      tag: String(r.tag),
      masteryRating: Number(r.mastery_rating),
      uncertainty: Number(r.uncertainty),
      halfLifeDays: Number(r.half_life_days),
      attemptsCount: Number(r.attempts_count),
      solvedCount: Number(r.solved_count),
      lastEventSec: Number(r.last_event_sec),
      updatedAt: String(r.updated_at),
    })),
    mlFeedbackEvents: feedbackRows.map((r) => ({
      id: String(r.id),
      handleLower: String(r.handle_lower),
      problemKey: String(r.problem_key),
      problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
      tags: parseArr<string>(r.tags_json),
      eventType: String(r.event_type),
      featureVector: parseArr<number>(r.feature_vector_json),
      outcomeLabel: r.outcome_label !== null && r.outcome_label !== undefined ? Number(r.outcome_label) : null,
      createdAtSec: Number(r.created_at_sec),
    })),
    picks: await repo.sql.all<import('./types.js').CoachPick>('SELECT * FROM coach_picks'),
    mlModelState: modelRows.map((r) => ({
      handleLower: String(r.handle_lower),
      stage: String(r.stage) as 'ML-0' | 'ML-1' | 'ML-2',
      weights: parseArr<number>(r.weights_json),
      bias: Number(r.bias ?? 0),
      alpha: Number(r.alpha ?? 0),
      samplesTrained: Number(r.samples_trained ?? 0),
      positiveSamples: Number(r.positive_samples ?? 0),
      negativeSamples: Number(r.negative_samples ?? 0),
      baselineLogLoss: r.baseline_log_loss !== null && r.baseline_log_loss !== undefined ? Number(r.baseline_log_loss) : null,
      mlLogLoss: r.ml_log_loss !== null && r.ml_log_loss !== undefined ? Number(r.ml_log_loss) : null,
      baselineNdcg: r.baseline_ndcg !== null && r.baseline_ndcg !== undefined ? Number(r.baseline_ndcg) : null,
      mlNdcg: r.ml_ndcg !== null && r.ml_ndcg !== undefined ? Number(r.ml_ndcg) : null,
      updatedAt: String(r.updated_at),
    })),
  };

  const checksumSha256 = sha256HexSync(JSON.stringify(data));
  return {
    app: 'ANODOS',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    checksumSha256,
    data,
  };
}

export function verifyLocalBackupJson(rawJson: string): AnodosLocalBackupEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Backup file is not valid JSON.', 400);
  }

  const check = backupEnvelopeSchema.safeParse(parsed);
  if (!check.success) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Backup failed schema validation: ${check.error.issues[0]?.message ?? 'malformed payload'}`,
      400,
    );
  }

  const computed = sha256HexSync(JSON.stringify(check.data.data));
  if (computed.toLowerCase() !== check.data.checksumSha256.toLowerCase()) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Backup integrity checksum verification failed — file may be corrupted or tampered with.',
      400,
    );
  }

  return check.data;
}

export async function importLocalBackup(
  repo: AnodosLocalRepository,
  rawJson: string,
  mode: 'merge' | 'replace' = 'merge',
): Promise<{ importedGoals: number; importedPlans: number; importedSessions: number; importedSaved: number; importedMlEvents: number }> {
  await repo.init();
  const envelope = verifyLocalBackupJson(rawJson);
  const { data } = envelope;

  await repo.sql.transaction(async () => {
    if (mode === 'replace') {
      await repo.sql.run('DELETE FROM training_plan_items');
      await repo.sql.run('DELETE FROM training_plans');
      await repo.sql.run('DELETE FROM training_goals');
      await repo.sql.run('DELETE FROM training_sessions');
      await repo.sql.run('DELETE FROM saved_problems');
      await repo.sql.run('DELETE FROM user_achievements');
      await repo.sql.run('DELETE FROM local_achievement_evaluations');
      await repo.sql.run('DELETE FROM local_achievement_checkpoints');
      await repo.sql.run('DELETE FROM ml_topic_mastery');
      await repo.sql.run('DELETE FROM coach_picks');
      await repo.sql.run('DELETE FROM ml_feedback_events');
      await repo.sql.run('DELETE FROM ml_model_state');
      await repo.sql.run('DELETE FROM ml_eval_history');
      await repo.sql.run('DELETE FROM local_accounts');
    }

    for (const acc of data.accounts) {
      await repo.sql.run(
        `INSERT INTO local_accounts (handle_lower, handle, is_primary, added_at, last_opened_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(handle_lower) DO UPDATE SET handle = excluded.handle, last_opened_at = excluded.last_opened_at`,
        [acc.handleLower, acc.handle, acc.isPrimary ? 1 : 0, acc.addedAt, acc.lastOpenedAt],
      );
    }

    await repo.sql.run(
      `UPDATE local_preferences SET
         active_handle = ?, theme = ?, locale = ?, timezone = ?, sync_interval_minutes = ?,
         relay_fallback_enabled = ?, quiet_hours_start = ?, quiet_hours_end = ?,
         notify_daily_reminder = ?, notify_achievements = ?, ml_enabled = ?, updated_at = ?
       WHERE id = 1`,
      [
        data.preferences.activeHandle,
        data.preferences.theme,
        data.preferences.locale,
        data.preferences.timezone,
        data.preferences.syncIntervalMinutes,
        data.preferences.relayFallbackEnabled ? 1 : 0,
        data.preferences.quietHoursStart,
        data.preferences.quietHoursEnd,
        data.preferences.notifyDailyReminder ? 1 : 0,
        data.preferences.notifyAchievements ? 1 : 0,
        data.preferences.mlEnabled ? 1 : 0,
        new Date().toISOString(),
      ],
    );

    for (const g of data.trainingGoals) {
      await repo.sql.run(
        `INSERT INTO training_goals (
           handle_lower, target_rating, daily_minutes, training_days_json, weak_topics_json,
           preferred_min_rating, preferred_max_rating, contest_prep_goal, weekly_solve_target, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(handle_lower) DO UPDATE SET
           target_rating = excluded.target_rating, daily_minutes = excluded.daily_minutes,
           training_days_json = excluded.training_days_json, weak_topics_json = excluded.weak_topics_json,
           preferred_min_rating = excluded.preferred_min_rating, preferred_max_rating = excluded.preferred_max_rating,
           contest_prep_goal = excluded.contest_prep_goal, weekly_solve_target = excluded.weekly_solve_target,
           updated_at = excluded.updated_at`,
        [
          g.handleLower,
          g.targetRating,
          g.dailyMinutes,
          JSON.stringify(g.trainingDays),
          JSON.stringify(g.weakTopics),
          g.preferredMinRating,
          g.preferredMaxRating,
          g.contestPrepGoal,
          g.weeklySolveTarget,
          g.updatedAt,
        ],
      );
    }

    for (const p of data.trainingPlans) {
      await repo.sql.run(
        `INSERT OR REPLACE INTO training_plans (id, handle_lower, week_start_date, week_end_date, status, summary_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [p.id, p.handleLower, p.weekStartDate, p.weekEndDate, p.status, p.summaryNote, p.createdAt, p.updatedAt],
      );
      for (const it of p.items) {
        await repo.sql.run(
          `INSERT OR REPLACE INTO training_plan_items (
             id, plan_id, day_index, scheduled_date, problem_key, problem_name,
             problem_rating, tags_json, item_type, reason, status, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            it.id,
            p.id,
            it.dayIndex,
            it.scheduledDate,
            it.problemKey,
            it.problemName,
            it.problemRating,
            JSON.stringify(it.tags),
            it.itemType,
            it.reason,
            it.status,
            it.completedAt,
          ],
        );
      }
    }

    for (const s of data.trainingSessions) {
      await repo.sql.run(
        `INSERT OR REPLACE INTO training_sessions (
           id, handle_lower, plan_id, title, status, started_at_ms, target_duration_sec,
           paused_at_ms, total_paused_ms, ended_at_ms, problem_queue_json, solved_keys_json, notes, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          s.id,
          s.handleLower,
          s.planId,
          s.title,
          s.status,
          s.startedAtMs,
          s.targetDurationSec,
          s.pausedAtMs,
          s.totalPausedMs,
          s.endedAtMs,
          JSON.stringify(s.problemQueueKeys),
          JSON.stringify(s.solvedKeys),
          s.notes,
          s.updatedAt,
        ],
      );
    }

    for (const b of data.savedProblems) {
      await repo.sql.run(
        `INSERT OR REPLACE INTO saved_problems (handle_lower, problem_key, problem_name, problem_rating, tags_json, notes, saved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [b.handleLower, b.problemKey, b.problemName, b.problemRating, JSON.stringify(b.tags), b.notes, b.savedAt],
      );
    }

    for (const a of data.userAchievements) {
      await repo.sql.run(
        `INSERT OR REPLACE INTO user_achievements (handle_lower, achievement_code, unlocked_at, progress_value, is_featured)
         SELECT ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM achievements WHERE code = ?)`,
        [a.handleLower, a.achievementCode, a.unlockedAt, a.progressValue, a.isFeatured ? 1 : 0, a.achievementCode],
      );
    }

    for (const m of data.mlTopicMastery) {
      await repo.sql.run(
        `INSERT OR REPLACE INTO ml_topic_mastery (
           handle_lower, tag, mastery_rating, uncertainty, half_life_days,
           attempts_count, solved_count, last_event_sec, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          m.handleLower,
          m.tag,
          m.masteryRating,
          m.uncertainty,
          m.halfLifeDays,
          m.attemptsCount,
          m.solvedCount,
          m.lastEventSec,
          m.updatedAt,
        ],
      );
    }

    for (const ev of data.mlFeedbackEvents) {
      await repo.sql.run(
        `INSERT OR IGNORE INTO ml_feedback_events (
           id, handle_lower, problem_key, problem_rating, tags_json,
           event_type, feature_vector_json, outcome_label, created_at_sec
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ev.id,
          ev.handleLower,
          ev.problemKey,
          ev.problemRating,
          JSON.stringify(ev.tags),
          ev.eventType,
          JSON.stringify(ev.featureVector),
          ev.outcomeLabel,
          ev.createdAtSec,
        ],
      );
    }

    for (const p of data.picks ?? []) {
      await repo.sql.run(`INSERT OR IGNORE INTO coach_picks
        (id,handle,problem,shown,rating,difficulty,tags,features,model,outcome,attempts,feedback,answered)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,[p.id,p.handle,p.problem,p.shown,p.rating,p.difficulty,p.tags,p.features,p.model,p.outcome,p.attempts,p.feedback,p.answered]);
    }
    for (const ms of data.mlModelState) {
      await repo.sql.run(
        `INSERT OR REPLACE INTO ml_model_state (
           handle_lower, stage, weights_json, bias, alpha, samples_trained,
           positive_samples, negative_samples, baseline_log_loss, ml_log_loss,
           baseline_ndcg, ml_ndcg, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ms.handleLower,
          ms.stage,
          JSON.stringify(ms.weights),
          ms.bias,
          ms.alpha,
          ms.samplesTrained,
          ms.positiveSamples,
          ms.negativeSamples,
          ms.baselineLogLoss,
          ms.mlLogLoss,
          ms.baselineNdcg,
          ms.mlNdcg,
          ms.updatedAt,
        ],
      );
    }
  });

  await repo.invalidateAnalyticsCache();

  return {
    importedGoals: data.trainingGoals.length,
    importedPlans: data.trainingPlans.length,
    importedSessions: data.trainingSessions.length,
    importedSaved: data.savedProblems.length,
    importedMlEvents: data.mlFeedbackEvents.length,
  };
}

/**
 * One-time non-destructive pull of legacy v1.0 Cloud Export (`GET /api/v1/auth/export`)
 * into local SQLite so existing authenticated users retain all goals, bookmarks & sessions.
 */
export async function importLegacyCloudExport(
  repo: AnodosLocalRepository,
  handle: string,
  cloudExport: Record<string, unknown>,
): Promise<{ importedGoals: number; importedSaved: number; importedSessions: number }> {
  await repo.init();
  const handleLower = normalizeHandle(handle);
  let importedGoals = 0;
  let importedSaved = 0;
  let importedSessions = 0;

  await repo.sql.transaction(async () => {
    const goals = Array.isArray(cloudExport.trainingGoals) ? cloudExport.trainingGoals : [];
    const latestGoal = goals[0] as Record<string, unknown> | undefined;
    if (latestGoal && typeof latestGoal === 'object' && Number(latestGoal.target_rating)>0) {
      await repo.saveGoal(handleLower, {
        targetRating: Number(latestGoal.target_rating),
        dailyMinutes: Number(latestGoal.daily_minutes ?? 60),
        trainingDays: parseArr<number>(latestGoal.training_days_json),
        weakTopics: parseArr<string>(latestGoal.weak_topics_json),
        preferredMinRating: Number(latestGoal.preferred_min_rating ?? 1000),
        preferredMaxRating: Number(latestGoal.preferred_max_rating ?? 1600),
        contestPrepGoal: String(latestGoal.contest_prep_goal ?? ''),
        weeklySolveTarget: Number(latestGoal.weekly_solve_target ?? 10),
      });
      importedGoals = 1;
    }

    const saved = Array.isArray(cloudExport.savedProblems) ? cloudExport.savedProblems : [];
    for (const raw of saved) {
      const r = raw as Record<string, unknown>;
      if (!r.problem_key) continue;
      await repo.saveProblemBookmark(handleLower, {
        problemKey: String(r.problem_key),
        problemName: String(r.problem_name ?? r.problem_key),
        problemRating: r.problem_rating !== null && r.problem_rating !== undefined ? Number(r.problem_rating) : null,
        tags: parseArr<string>(r.tags_json),
        notes: String(r.notes ?? ''),
      });
      importedSaved += 1;
    }

    const sessions = Array.isArray(cloudExport.trainingSessions) ? cloudExport.trainingSessions : [];
    for (const raw of sessions) {
      const r = raw as Record<string, unknown>;
      if (!r.id) continue;
      await repo.sql.run(
        `INSERT OR IGNORE INTO training_sessions (
           id, handle_lower, plan_id, title, status, started_at_ms, target_duration_sec,
           paused_at_ms, total_paused_ms, ended_at_ms, problem_queue_json, solved_keys_json, notes, updated_at
         ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(r.id),
          handleLower,
          String(r.title ?? 'Imported Practice Session'),
          String(r.status ?? 'completed'),
          Number(r.started_at_ms ?? Date.now()),
          Number(r.target_duration_sec ?? 3600),
          r.paused_at_ms !== null && r.paused_at_ms !== undefined ? Number(r.paused_at_ms) : null,
          Number(r.total_paused_ms ?? 0),
          r.ended_at_ms !== null && r.ended_at_ms !== undefined ? Number(r.ended_at_ms) : null,
          String(r.problem_queue_json ?? '[]'),
          String(r.solved_keys_json ?? '[]'),
          String(r.notes ?? ''),
          String(r.updated_at ?? new Date().toISOString()),
        ],
      );
      importedSessions += 1;
    }
  });

  return { importedGoals, importedSaved, importedSessions };
}

/**
 * Completely wipes all local user data, CF caches, training state, and ML weights on device.
 */
export async function wipeAllLocalData(repo: AnodosLocalRepository): Promise<void> {
  await repo.init();
  await repo.sql.transaction(async () => {
    const tables = [
      'local_accounts',
      'local_sync_state',
      'cf_profiles',
      'cf_rating_history',
      'cf_submissions',
      'cf_solved_problems',
      'cf_problem_tags',
      'cf_problem_catalog',
      'cf_contests',
      'training_plan_items',
      'training_plans',
      'training_goals',
      'training_sessions',
      'saved_problems',
      'user_achievements',
      'local_achievement_evaluations',
      'local_achievement_checkpoints',
      'local_notifications',
      'coach_picks',
      'ml_topic_mastery',
      'ml_feedback_events',
      'ml_model_state',
      'ml_eval_history',
      'local_analytics_cache',
    ];
    for (const t of tables) {
      await repo.sql.run(`DELETE FROM ${t}`);
    }
    const optionalContestTables = [
      'contest_meta_cache',
      'contest_public_schedule',
      'contest_problems_cache',
      'contest_submissions_detail',
      'contest_analyses',
      'contest_pattern_snapshots',
      'contest_fetch_state',
    ];
    for (const t of optionalContestTables) {
      try {
        await repo.sql.run(`DELETE FROM ${t}`);
      } catch {
        // Table not initialized yet — safe to skip
      }
    }
    const now = new Date().toISOString();
    await repo.sql.run(
      `UPDATE local_preferences SET active_handle = NULL, updated_at = ? WHERE id = 1`,
      [now],
    );
    await repo.sql.run(
      `UPDATE local_catalog_sync_state SET last_synced_at_ms = 0, problem_count = 0, last_source = 'none', updated_at = ? WHERE id = 1`,
      [now],
    );
  });
  await repo.invalidateAnalyticsCache();
}
