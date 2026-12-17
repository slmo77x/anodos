import type { D1Database } from '@cloudflare/workers-types';
import { Hono } from 'hono';
import {
  AppError,
  buildCodeforcesProblemUrl,
  normalizeHandle,
  parseProblemKey,
  type CatalogProblem,
  type CfSubmissionRecord,
} from '@anodos/shared';
import { challengeRespondSchema, createChallengeSchema } from '@anodos/validation';
import type { CodeforcesClient } from '@anodos/codeforces';
import {
  ARENA_FAIRNESS_DISCLAIMER,
  evaluateArenaMatch,
  selectChallengeProblems,
} from '@anodos/arena';
import type { Env } from '../env.js';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { generateUuid } from '../lib/crypto.js';
import {
  getCachedSolvedProblems,
  getCachedSubmissions,
  safeJsonArray,
  syncCodeforcesHandle,
  syncProblemCatalog,
} from '../services/cf-sync.js';

export async function verifyChallengeState(
  db: D1Database,
  env: Env,
  challengeId: string,
  opts: { forceSync?: boolean; nowSec?: number; cfClient?: CodeforcesClient } = {},
) {
  const challenge = await db.prepare('SELECT * FROM challenges WHERE id = ?').bind(challengeId).first<Record<string, unknown>>();
  if (!challenge) throw new AppError('NOT_FOUND', 'Challenge not found.', 404);

  const status = String(challenge.status);
  const startedAt = typeof challenge.started_at === 'number' ? challenge.started_at : null;
  const endsAt = typeof challenge.ends_at === 'number' ? challenge.ends_at : null;
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);

  // Only active challenges or completed challenges within 15-minute late-sync recalc window can be re-verified
  const lateRecalcWindowSec = 15 * 60;
  const canEvaluate =
    startedAt !== null &&
    endsAt !== null &&
    (status === 'active' || (status === 'completed' && nowSec <= endsAt + lateRecalcWindowSec));

  if (!canEvaluate) {
    return loadChallengeDetail(db, challengeId);
  }

  const [{ results: partRows }, { results: probRows }] = await Promise.all([
    db
      .prepare(
        `SELECT cp.*, u.handle
         FROM challenge_participants cp
         JOIN users u ON u.id = cp.user_id
         WHERE cp.challenge_id = ?`,
      )
      .bind(challengeId)
      .all<Record<string, unknown>>(),
    db
      .prepare('SELECT * FROM challenge_problems WHERE challenge_id = ? ORDER BY problem_order ASC')
      .bind(challengeId)
      .all<Record<string, unknown>>(),
  ]);

  const participants = (partRows ?? []).map((p) => ({
    userId: String(p.user_id),
    handle: String(p.handle),
    handleLower: String(p.cf_handle_lower),
  }));

  const submissionsByUserId: Record<string, CfSubmissionRecord[]> = {};
  for (const p of participants) {
    if (opts.forceSync) {
      try {
        const synced = await syncCodeforcesHandle(db, env, p.handle, {
          force: true,
          cfClient: opts.cfClient,
        });
        submissionsByUserId[p.userId] = synced.submissions;
        continue;
      } catch {
        // Fallback to cached submissions if Codeforces temporarily errors
      }
    }
    submissionsByUserId[p.userId] = await getCachedSubmissions(db, p.handleLower);
  }

  const evaluation = evaluateArenaMatch({
    startedAt: startedAt!,
    endsAt: endsAt!,
    nowSec,
    problems: (probRows ?? []).map((pr) => ({
      problemKey: String(pr.problem_key),
      basePoints: Number(pr.base_points),
    })),
    participants: participants.map((p) => ({ userId: p.userId, handle: p.handle })),
    submissionsByUserId,
  });

  // Persist verified solves idempotently & update participant standings
  const statements = [];
  for (const solve of evaluation.verifiedSolves) {
    statements.push(
      db
        .prepare(
          `INSERT INTO challenge_results (
             id, challenge_id, user_id, problem_key, cf_submission_id, accepted_at, wrong_attempts, points_awarded
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(challenge_id, user_id, problem_key) DO UPDATE SET
             cf_submission_id = excluded.cf_submission_id,
             accepted_at = excluded.accepted_at,
             wrong_attempts = excluded.wrong_attempts,
             points_awarded = excluded.points_awarded,
             verified_at = datetime('now')`,
        )
        .bind(
          generateUuid(),
          challengeId,
          solve.userId,
          solve.problemKey,
          solve.cfSubmissionId,
          solve.acceptedAt,
          solve.wrongAttempts,
          solve.pointsAwarded,
        ),
    );
  }

  for (const standing of evaluation.standings) {
    statements.push(
      db
        .prepare(
          `UPDATE challenge_participants
           SET score = ?, solved_count = ?, penalty_seconds = ?, last_verified_at = datetime('now')
           WHERE challenge_id = ? AND user_id = ?`,
        )
        .bind(standing.score, standing.solvedCount, standing.penaltySeconds, challengeId, standing.userId),
    );
  }

  const wasActive = status === 'active';
  if (evaluation.shouldFinalize) {
    statements.push(
      db
        .prepare(
          `UPDATE challenges
           SET status = 'completed',
               completed_at = COALESCE(completed_at, ?),
               winner_user_id = ?,
               is_draw = ?,
               updated_at = datetime('now')
           WHERE id = ?`,
        )
        .bind(nowSec, evaluation.winnerUserId, evaluation.isDraw ? 1 : 0, challengeId),
    );
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }

  // Emit result notifications on first transition to completed
  if (wasActive && evaluation.shouldFinalize) {
    const winnerHandle = participants.find((p) => p.userId === evaluation.winnerUserId)?.handle;
    const summaryText = evaluation.isDraw
      ? 'Arena 1v1 match ended in a Draw!'
      : `Arena 1v1 match completed — Winner: ${winnerHandle ?? 'Verified Participant'}`;

    await db.batch(
      participants.map((p) =>
        db
          .prepare(
            `INSERT INTO notifications (id, user_id, type, title, body, data_json)
             VALUES (?, ?, 'challenge_result', 'Arena Match Result', ?, ?)`,
          )
          .bind(
            generateUuid(),
            p.userId,
            summaryText,
            JSON.stringify({ challengeId, winnerUserId: evaluation.winnerUserId, isDraw: evaluation.isDraw }),
          ),
      ),
    );
  }

  return loadChallengeDetail(db, challengeId);
}

export async function loadChallengeDetail(db: D1Database, challengeId: string) {
  const ch = await db.prepare('SELECT * FROM challenges WHERE id = ?').bind(challengeId).first<Record<string, unknown>>();
  if (!ch) throw new AppError('NOT_FOUND', 'Challenge not found.', 404);

  const [{ results: participants }, { results: problems }, { results: results }] = await Promise.all([
    db
      .prepare(
        `SELECT cp.*, u.handle, u.display_name, cf.rating, cf.rank
         FROM challenge_participants cp
         JOIN users u ON u.id = cp.user_id
         LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
         WHERE cp.challenge_id = ?
         ORDER BY cp.score DESC, cp.solved_count DESC, cp.penalty_seconds ASC`,
      )
      .bind(challengeId)
      .all<Record<string, unknown>>(),
    db
      .prepare('SELECT * FROM challenge_problems WHERE challenge_id = ? ORDER BY problem_order ASC')
      .bind(challengeId)
      .all<Record<string, unknown>>(),
    db
      .prepare('SELECT * FROM challenge_results WHERE challenge_id = ? ORDER BY accepted_at ASC')
      .bind(challengeId)
      .all<Record<string, unknown>>(),
  ]);

  return {
    id: String(ch.id),
    creatorId: String(ch.creator_id),
    squadId: (ch.squad_id as string | null) ?? null,
    mode: String(ch.mode),
    status: String(ch.status),
    difficultyMin: Number(ch.difficulty_min),
    difficultyMax: Number(ch.difficulty_max),
    topics: safeJsonArray(ch.topics_json),
    problemCount: Number(ch.problem_count),
    durationMinutes: Number(ch.duration_minutes),
    startedAt: typeof ch.started_at === 'number' ? ch.started_at : null,
    endsAt: typeof ch.ends_at === 'number' ? ch.ends_at : null,
    completedAt: typeof ch.completed_at === 'number' ? ch.completed_at : null,
    winnerUserId: (ch.winner_user_id as string | null) ?? null,
    isDraw: Number(ch.is_draw ?? 0) === 1,
    rematchOfId: (ch.rematch_of_id as string | null) ?? null,
    fairnessNote: String(ch.fairness_note || ARENA_FAIRNESS_DISCLAIMER),
    createdAt: String(ch.created_at),
    participants: (participants ?? []).map((p) => ({
      userId: String(p.user_id),
      handle: String(p.handle),
      displayName: String(p.display_name),
      rating: typeof p.rating === 'number' ? p.rating : null,
      invitationStatus: String(p.invitation_status),
      score: Number(p.score ?? 0),
      solvedCount: Number(p.solved_count ?? 0),
      penaltySeconds: Number(p.penalty_seconds ?? 0),
      lastVerifiedAt: (p.last_verified_at as string | null) ?? null,
    })),
    problems: (problems ?? []).map((pr) => {
      const pk = parseProblemKey(String(pr.problem_key));
      return {
        problemKey: String(pr.problem_key),
        problemOrder: Number(pr.problem_order),
        problemName: String(pr.problem_name),
        problemRating: typeof pr.problem_rating === 'number' ? pr.problem_rating : null,
        tags: safeJsonArray(pr.tags_json),
        basePoints: Number(pr.base_points),
        url: buildCodeforcesProblemUrl({ contestId: pk.contestId, index: pk.index }),
      };
    }),
    results: (results ?? []).map((r) => ({
      userId: String(r.user_id),
      problemKey: String(r.problem_key),
      cfSubmissionId: Number(r.cf_submission_id),
      acceptedAt: Number(r.accepted_at),
      wrongAttempts: Number(r.wrong_attempts ?? 0),
      pointsAwarded: Number(r.points_awarded ?? 0),
      verifiedAt: String(r.verified_at),
    })),
  };
}

export async function finalizeExpiredChallengesCron(db: D1Database, env: Env): Promise<number> {
  const nowSec = Math.floor(Date.now() / 1000);
  const { results } = await db
    .prepare(`SELECT id FROM challenges WHERE status = 'active' AND ends_at <= ? LIMIT 10`)
    .bind(nowSec)
    .all<{ id: string }>();

  let processed = 0;
  for (const row of results ?? []) {
    await verifyChallengeState(db, env, row.id, { forceSync: true, nowSec }).catch(() => {});
    processed += 1;
  }
  return processed;
}

export function createArenaRoutes(getCfClient?: (env: Env) => CodeforcesClient) {
  const router = new Hono<AuthMiddlewareEnv>();

  async function ensureCatalog(db: D1Database, env: Env): Promise<CatalogProblem[]> {
    const countRow = await db.prepare('SELECT COUNT(*) as c FROM cf_problem_catalog').first<{ c: number }>();
    if ((countRow?.c ?? 0) === 0) {
      await syncProblemCatalog(db, env, { cfClient: getCfClient?.(env) });
    }
    const { results } = await db
      .prepare('SELECT problem_key, contest_id, problem_index, name, rating, tags_json, solved_count FROM cf_problem_catalog WHERE rating IS NOT NULL LIMIT 2000')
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

  // List User's Challenges
  router.get('/challenges', requireAuth, async (c) => {
    const user = c.get('user')!;
    const { results } = await c.env.DB.prepare(
      `SELECT c.*, cp.invitation_status as my_invitation_status
       FROM challenges c
       JOIN challenge_participants cp ON cp.challenge_id = c.id AND cp.user_id = ?
       ORDER BY c.created_at DESC
       LIMIT 30`,
    )
      .bind(user.id)
      .all<Record<string, unknown>>();

    const items = [];
    for (const ch of results ?? []) {
      const { results: parts } = await c.env.DB.prepare(
        `SELECT cp.user_id, u.handle, cp.score, cp.solved_count, cp.invitation_status
         FROM challenge_participants cp
         JOIN users u ON u.id = cp.user_id
         WHERE cp.challenge_id = ?`,
      )
        .bind(String(ch.id))
        .all<Record<string, unknown>>();

      items.push({
        id: String(ch.id),
        status: String(ch.status),
        difficultyMin: Number(ch.difficulty_min),
        difficultyMax: Number(ch.difficulty_max),
        problemCount: Number(ch.problem_count),
        durationMinutes: Number(ch.duration_minutes),
        startedAt: typeof ch.started_at === 'number' ? ch.started_at : null,
        endsAt: typeof ch.ends_at === 'number' ? ch.ends_at : null,
        winnerUserId: (ch.winner_user_id as string | null) ?? null,
        isDraw: Number(ch.is_draw ?? 0) === 1,
        myInvitationStatus: String(ch.my_invitation_status),
        participants: (parts ?? []).map((p) => ({
          userId: String(p.user_id),
          handle: String(p.handle),
          score: Number(p.score ?? 0),
          solvedCount: Number(p.solved_count ?? 0),
          invitationStatus: String(p.invitation_status),
        })),
      });
    }

    return c.json({ items });
  });

  // Create 1v1 Challenge Invitation
  router.post('/challenges', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createChallengeSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid challenge parameters', 400);
    }

    const d = parsed.data;
    const opponent = d.opponentUserId
      ? await c.env.DB.prepare(
          `SELECT u.id, u.handle, u.handle_lower, COALESCE(p.allow_challenges, 1) as allow_challenges
           FROM users u LEFT JOIN user_preferences p ON p.user_id = u.id
           WHERE u.id = ? AND u.status = 'active'`,
        )
          .bind(d.opponentUserId)
          .first<Record<string, unknown>>()
      : await c.env.DB.prepare(
          `SELECT u.id, u.handle, u.handle_lower, COALESCE(p.allow_challenges, 1) as allow_challenges
           FROM users u LEFT JOIN user_preferences p ON p.user_id = u.id
           WHERE u.handle_lower = ? AND u.status = 'active'`,
        )
          .bind(normalizeHandle(d.opponentHandle!))
          .first<Record<string, unknown>>();

    if (!opponent) throw new AppError('NOT_FOUND', 'Opponent ANODOS user not found.', 404);
    const opponentId = String(opponent.id);
    if (opponentId === user.id) {
      throw new AppError('VALIDATION_ERROR', 'You cannot challenge yourself.', 400);
    }
    if (Number(opponent.allow_challenges) === 0) {
      throw new AppError('FORBIDDEN', 'This competitor has disabled Arena challenge invitations.', 403);
    }

    // Gather both players' solved sets (plus any previous rematch problems) to guarantee unseen problems
    const [mySolved, oppSolved, catalog] = await Promise.all([
      getCachedSolvedProblems(c.env.DB, user.handleLower),
      getCachedSolvedProblems(c.env.DB, String(opponent.handle_lower)),
      ensureCatalog(c.env.DB, c.env),
    ]);

    const excluded = new Set<string>([
      ...mySolved.map((p) => p.problemKey),
      ...oppSolved.map((p) => p.problemKey),
    ]);

    if (d.rematchOfId) {
      const { results: prevProbs } = await c.env.DB.prepare(
        'SELECT problem_key FROM challenge_problems WHERE challenge_id = ?',
      )
        .bind(d.rematchOfId)
        .all<{ problem_key: string }>();
      for (const p of prevProbs ?? []) excluded.add(p.problem_key);
    }

    const selectedProblems = selectChallengeProblems({
      catalog,
      excludedProblemKeys: excluded,
      difficultyMin: d.difficultyMin,
      difficultyMax: d.difficultyMax,
      topics: d.topics,
      count: d.problemCount,
      seed: Date.now() ^ user.id.charCodeAt(0),
    });

    const challengeId = generateUuid();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO challenges (
           id, creator_id, squad_id, mode, status, difficulty_min, difficulty_max,
           topics_json, problem_count, duration_minutes, rematch_of_id, fairness_note
         ) VALUES (?, ?, ?, '1v1', 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        challengeId,
        user.id,
        d.squadId ?? null,
        d.difficultyMin,
        d.difficultyMax,
        JSON.stringify(d.topics),
        d.problemCount,
        d.durationMinutes,
        d.rematchOfId ?? null,
        ARENA_FAIRNESS_DISCLAIMER,
      ),
      c.env.DB.prepare(
        `INSERT INTO challenge_participants (challenge_id, user_id, cf_handle_lower, invitation_status, joined_at)
         VALUES (?, ?, ?, 'accepted', datetime('now'))`,
      ).bind(challengeId, user.id, user.handleLower),
      c.env.DB.prepare(
        `INSERT INTO challenge_participants (challenge_id, user_id, cf_handle_lower, invitation_status)
         VALUES (?, ?, ?, 'pending')`,
      ).bind(challengeId, opponentId, String(opponent.handle_lower)),
      ...selectedProblems.map((p) =>
        c.env.DB.prepare(
          `INSERT INTO challenge_problems (challenge_id, problem_key, problem_order, problem_name, problem_rating, tags_json, base_points)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(challengeId, p.problemKey, p.problemOrder, p.name, p.rating, JSON.stringify(p.tags), p.basePoints),
      ),
      c.env.DB.prepare(
        `INSERT INTO notifications (id, user_id, type, title, body, data_json)
         VALUES (?, ?, 'challenge_invite', '1v1 Arena Challenge Invitation', ?, ?)`,
      ).bind(
        generateUuid(),
        opponentId,
        `${user.handle} challenged you to a ${d.problemCount}-problem (${d.difficultyMin}–${d.difficultyMax}) match for ${d.durationMinutes} min.`,
        JSON.stringify({ challengeId, fromHandle: user.handle }),
      ),
    ]);

    const detail = await loadChallengeDetail(c.env.DB, challengeId);
    return c.json({ challenge: detail }, 201);
  });

  // Get Challenge Detail (Participant or Admin/Moderator only — IDOR protected!)
  router.get('/challenges/:id', requireAuth, async (c) => {
    const user = c.get('user')!;
    const challengeId = c.req.param('id');
    const detail = await loadChallengeDetail(c.env.DB, challengeId);
    const isParticipant = detail.participants.some((p) => p.userId === user.id);
    if (!isParticipant && user.role !== 'admin' && user.role !== 'moderator') {
      throw new AppError('FORBIDDEN', 'Only match participants can view this Arena match.', 403);
    }
    return c.json({ challenge: detail });
  });

  // Accept or Decline Challenge Invitation (STRICT: Invited opponent only!)
  router.post('/challenges/:id/respond', requireAuth, async (c) => {
    const user = c.get('user')!;
    const challengeId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = challengeRespondSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'decision must be accept or decline.', 400);
    }

    const ch = await c.env.DB.prepare('SELECT * FROM challenges WHERE id = ?')
      .bind(challengeId)
      .first<Record<string, unknown>>();
    if (!ch) throw new AppError('NOT_FOUND', 'Challenge not found.', 404);
    if (String(ch.status) !== 'pending') {
      throw new AppError('CONFLICT', `Challenge is already ${String(ch.status)}.`, 409);
    }

    const part = await c.env.DB.prepare(
      'SELECT invitation_status FROM challenge_participants WHERE challenge_id = ? AND user_id = ?',
    )
      .bind(challengeId, user.id)
      .first<{ invitation_status: string }>();

    if (!part || part.invitation_status !== 'pending') {
      throw new AppError('FORBIDDEN', 'You do not have a pending invitation for this challenge.', 403);
    }

    if (parsed.data.decision === 'decline') {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE challenge_participants SET invitation_status = 'declined' WHERE challenge_id = ? AND user_id = ?`,
        ).bind(challengeId, user.id),
        c.env.DB.prepare(
          `UPDATE challenges SET status = 'declined', updated_at = datetime('now') WHERE id = ?`,
        ).bind(challengeId),
      ]);
      const detail = await loadChallengeDetail(c.env.DB, challengeId);
      return c.json({ challenge: detail });
    }

    // Server-authoritative match start & deadline timestamps
    const startedAt = Math.floor(Date.now() / 1000);
    const endsAt = startedAt + Number(ch.duration_minutes) * 60;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE challenge_participants
         SET invitation_status = 'accepted', joined_at = datetime('now')
         WHERE challenge_id = ? AND user_id = ?`,
      ).bind(challengeId, user.id),
      c.env.DB.prepare(
        `UPDATE challenges
         SET status = 'active', started_at = ?, ends_at = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).bind(startedAt, endsAt, challengeId),
    ]);

    const detail = await loadChallengeDetail(c.env.DB, challengeId);
    return c.json({ challenge: detail });
  });

  // Server-Authoritative Verification against Live Codeforces Submissions
  router.post('/challenges/:id/verify', requireAuth, async (c) => {
    const user = c.get('user')!;
    const challengeId = c.req.param('id');
    const part = await c.env.DB.prepare(
      'SELECT 1 as ok FROM challenge_participants WHERE challenge_id = ? AND user_id = ?',
    )
      .bind(challengeId, user.id)
      .first();
    if (!part && user.role !== 'admin' && user.role !== 'moderator') {
      throw new AppError('FORBIDDEN', 'Only match participants can trigger verification.', 403);
    }

    const detail = await verifyChallengeState(c.env.DB, c.env, challengeId, {
      forceSync: true,
      cfClient: getCfClient?.(c.env),
    });
    return c.json({ challenge: detail });
  });

  // Rematch Endpoint (Reuses opponent & parameters, excludes prior match problems)
  router.post('/challenges/:id/rematch', requireAuth, async (c) => {
    const user = c.get('user')!;
    const prevId = c.req.param('id');
    const prev = await loadChallengeDetail(c.env.DB, prevId);
    const opponent = prev.participants.find((p) => p.userId !== user.id);
    if (!opponent || !prev.participants.some((p) => p.userId === user.id)) {
      throw new AppError('FORBIDDEN', 'Only match participants can request a rematch.', 403);
    }

    const [mySolved, oppSolved, catalog] = await Promise.all([
      getCachedSolvedProblems(c.env.DB, user.handleLower),
      getCachedSolvedProblems(c.env.DB, normalizeHandle(opponent.handle)),
      ensureCatalog(c.env.DB, c.env),
    ]);
    const excluded = new Set<string>([
      ...mySolved.map((p) => p.problemKey),
      ...oppSolved.map((p) => p.problemKey),
      ...prev.problems.map((p) => p.problemKey),
    ]);

    const selectedProblems = selectChallengeProblems({
      catalog,
      excludedProblemKeys: excluded,
      difficultyMin: prev.difficultyMin,
      difficultyMax: prev.difficultyMax,
      topics: prev.topics,
      count: prev.problemCount,
      seed: Date.now() + 997,
    });

    const newId = generateUuid();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO challenges (
           id, creator_id, squad_id, mode, status, difficulty_min, difficulty_max,
           topics_json, problem_count, duration_minutes, rematch_of_id, fairness_note
         ) VALUES (?, ?, ?, '1v1', 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        newId,
        user.id,
        prev.squadId,
        prev.difficultyMin,
        prev.difficultyMax,
        JSON.stringify(prev.topics),
        prev.problemCount,
        prev.durationMinutes,
        prevId,
        ARENA_FAIRNESS_DISCLAIMER,
      ),
      c.env.DB.prepare(
        `INSERT INTO challenge_participants (challenge_id, user_id, cf_handle_lower, invitation_status, joined_at)
         VALUES (?, ?, ?, 'accepted', datetime('now'))`,
      ).bind(newId, user.id, user.handleLower),
      c.env.DB.prepare(
        `INSERT INTO challenge_participants (challenge_id, user_id, cf_handle_lower, invitation_status)
         VALUES (?, ?, ?, 'pending')`,
      ).bind(newId, opponent.userId, normalizeHandle(opponent.handle)),
      ...selectedProblems.map((p) =>
        c.env.DB.prepare(
          `INSERT INTO challenge_problems (challenge_id, problem_key, problem_order, problem_name, problem_rating, tags_json, base_points)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(newId, p.problemKey, p.problemOrder, p.name, p.rating, JSON.stringify(p.tags), p.basePoints),
      ),
    ]);

    const detail = await loadChallengeDetail(c.env.DB, newId);
    return c.json({ challenge: detail }, 201);
  });

  return router;
}
