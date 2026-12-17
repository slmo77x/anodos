import { Hono } from 'hono';
import {
  AppError,
  getRankByOfficialName,
  getSkillDivision,
  normalizeHandle,
  type SkillDivision,
} from '@anodos/shared';
import { createSquadSchema, friendRequestSchema, joinSquadSchema } from '@anodos/validation';
import {
  computeAscentIndex,
  computeCalendarAnalytics,
  computeProblemAnalytics,
} from '@anodos/analytics';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { generateRandomToken, generateUuid } from '../lib/crypto.js';
import {
  getCachedRatingHistory,
  getCachedSolvedProblems,
  getCachedSubmissions,
} from '../services/cf-sync.js';

export function createSocialRoutes() {
  const router = new Hono<AuthMiddlewareEnv>();

  function normalizePair(a: string, b: string): [string, string] {
    return a < b ? [a, b] : [b, a];
  }

  async function computeUserWindowTelemetry(
    db: AuthMiddlewareEnv['Bindings']['DB'],
    handleLower: string,
    rating: number | null,
    windowDays: number,
  ) {
    const [solved, ratingHistory] = await Promise.all([
      getCachedSolvedProblems(db, handleLower),
      getCachedRatingHistory(db, handleLower),
    ]);
    const cutoffSec = Math.floor(Date.now() / 1000) - windowDays * 86400;
    const solvedInWindow = solved.filter((sp) => sp.firstAcceptedAt >= cutoffSec);
    const activeDaySet = new Set(
      solvedInWindow.map((sp) => new Date(sp.firstAcceptedAt * 1000).toISOString().slice(0, 10)),
    );
    const contestsInWindow = ratingHistory.filter((r) => r.ratingUpdateTimeSeconds >= cutoffSec).length;

    const index = computeAscentIndex({
      solvedInWindow,
      activeDaysInWindow: activeDaySet.size,
      contestsInWindow,
      userRating: rating,
    });

    return {
      ascentIndex: index.score,
      breakdown: index.breakdown,
      solvedInWindow: solvedInWindow.length,
      activeDaysInWindow: activeDaySet.size,
      contestsInWindow,
      totalUniqueSolved: solved.length,
    };
  }

  // Search ANODOS Users
  router.get('/users/search', requireAuth, async (c) => {
    const user = c.get('user')!;
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 1) return c.json({ items: [] });

    const pattern = `%${q.toLowerCase()}%`;
    const { results } = await c.env.DB.prepare(
      `SELECT u.id, u.handle, u.display_name, u.profile_visibility, u.is_cf_verified,
              cf.rating, cf.max_rating, cf.rank, cf.avatar
       FROM users u
       LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
       WHERE u.status = 'active' AND u.id != ? AND u.profile_visibility != 'private'
         AND (u.handle_lower LIKE ? OR LOWER(u.display_name) LIKE ?)
       ORDER BY COALESCE(cf.rating, 0) DESC
       LIMIT 20`,
    )
      .bind(user.id, pattern, pattern)
      .all<Record<string, unknown>>();

    return c.json({
      items: (results ?? []).map((r) => ({
        id: String(r.id),
        handle: String(r.handle),
        displayName: String(r.display_name),
        isCfVerified: Number(r.is_cf_verified) === 1,
        rating: typeof r.rating === 'number' ? r.rating : null,
        maxRating: typeof r.max_rating === 'number' ? r.max_rating : null,
        rank: (r.rank as string | null) ?? null,
        avatar: (r.avatar as string | null) ?? null,
      })),
    });
  });

  // Friends List + Incoming/Outgoing Pending Requests
  router.get('/friends', requireAuth, async (c) => {
    const user = c.get('user')!;

    const [friendsRes, incomingRes, outgoingRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT u.id, u.handle, u.handle_lower, u.display_name, u.is_cf_verified,
                cf.rating, cf.max_rating, cf.rank, cf.avatar, f.created_at as friends_since
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_a_id = ? THEN f.user_b_id ELSE f.user_a_id END
         LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
         WHERE (f.user_a_id = ? OR f.user_b_id = ?) AND u.status = 'active'
         ORDER BY COALESCE(cf.rating, 0) DESC`,
      )
        .bind(user.id, user.id, user.id)
        .all<Record<string, unknown>>(),

      c.env.DB.prepare(
        `SELECT fr.id, fr.created_at, u.id as user_id, u.handle, u.display_name, cf.rating, cf.rank
         FROM friend_requests fr
         JOIN users u ON u.id = fr.sender_id
         LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
         WHERE fr.receiver_id = ? AND fr.status = 'pending' AND u.status = 'active'
         ORDER BY fr.created_at DESC`,
      )
        .bind(user.id)
        .all<Record<string, unknown>>(),

      c.env.DB.prepare(
        `SELECT fr.id, fr.created_at, u.id as user_id, u.handle, u.display_name, cf.rating, cf.rank
         FROM friend_requests fr
         JOIN users u ON u.id = fr.receiver_id
         LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
         WHERE fr.sender_id = ? AND fr.status = 'pending' AND u.status = 'active'
         ORDER BY fr.created_at DESC`,
      )
        .bind(user.id)
        .all<Record<string, unknown>>(),
    ]);

    return c.json({
      friends: (friendsRes.results ?? []).map((r) => ({
        id: String(r.id),
        handle: String(r.handle),
        displayName: String(r.display_name),
        rating: typeof r.rating === 'number' ? r.rating : null,
        maxRating: typeof r.max_rating === 'number' ? r.max_rating : null,
        rank: (r.rank as string | null) ?? null,
        rankInfo: getRankByOfficialName(r.rank as string | null, typeof r.rating === 'number' ? r.rating : null),
        avatar: (r.avatar as string | null) ?? null,
        friendsSince: String(r.friends_since),
      })),
      incomingRequests: (incomingRes.results ?? []).map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        handle: String(r.handle),
        displayName: String(r.display_name),
        rating: typeof r.rating === 'number' ? r.rating : null,
        rank: (r.rank as string | null) ?? null,
        createdAt: String(r.created_at),
      })),
      outgoingRequests: (outgoingRes.results ?? []).map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        handle: String(r.handle),
        displayName: String(r.display_name),
        rating: typeof r.rating === 'number' ? r.rating : null,
        rank: (r.rank as string | null) ?? null,
        createdAt: String(r.created_at),
      })),
    });
  });

  // Send Friend Request
  router.post('/friends/requests', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = friendRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid friend request', 400);
    }

    const target = parsed.data.targetUserId
      ? await c.env.DB.prepare(`SELECT id, handle FROM users WHERE id = ? AND status = 'active'`)
          .bind(parsed.data.targetUserId)
          .first<{ id: string; handle: string }>()
      : await c.env.DB.prepare(`SELECT id, handle FROM users WHERE handle_lower = ? AND status = 'active'`)
          .bind(normalizeHandle(parsed.data.targetHandle!))
          .first<{ id: string; handle: string }>();

    if (!target) {
      throw new AppError('NOT_FOUND', 'Target ANODOS user not found.', 404);
    }
    if (target.id === user.id) {
      throw new AppError('VALIDATION_ERROR', 'You cannot send a friend request to yourself.', 400);
    }

    const [a, b] = normalizePair(user.id, target.id);
    const alreadyFriends = await c.env.DB.prepare(
      'SELECT 1 as ok FROM friendships WHERE user_a_id = ? AND user_b_id = ?',
    )
      .bind(a, b)
      .first();
    if (alreadyFriends) {
      throw new AppError('CONFLICT', 'You are already friends with this user.', 409);
    }

    const reqId = generateUuid();
    await c.env.DB.prepare(
      `INSERT INTO friend_requests (id, sender_id, receiver_id, status)
       VALUES (?, ?, ?, 'pending')
       ON CONFLICT(sender_id, receiver_id) DO UPDATE SET status = 'pending', created_at = datetime('now'), responded_at = NULL`,
    )
      .bind(reqId, user.id, target.id)
      .run();

    // Retrieve canonical request id (in case of conflict update)
    const saved = await c.env.DB.prepare(
      'SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ?',
    )
      .bind(user.id, target.id)
      .first<{ id: string }>();

    await c.env.DB.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, data_json)
       VALUES (?, ?, 'friend_request', 'New Friend Request', ?, ?)`,
    )
      .bind(
        generateUuid(),
        target.id,
        `${user.handle} sent you a friend request on ANODOS.`,
        JSON.stringify({ requestId: saved?.id ?? reqId, fromUserId: user.id, fromHandle: user.handle }),
      )
      .run();

    return c.json({ id: saved?.id ?? reqId, targetUserId: target.id, status: 'pending' }, 201);
  });

  // Accept or Reject Friend Request (STRICT: only receiver_id authorized!)
  router.post('/friends/requests/:id/respond', requireAuth, async (c) => {
    const user = c.get('user')!;
    const reqId = c.req.param('id');
    const body = (await c.req.json().catch(() => null)) as { decision?: string } | null;
    if (body?.decision !== 'accept' && body?.decision !== 'reject') {
      throw new AppError('VALIDATION_ERROR', 'decision must be accept or reject.', 400);
    }

    const reqRow = await c.env.DB.prepare('SELECT * FROM friend_requests WHERE id = ?')
      .bind(reqId)
      .first<Record<string, unknown>>();
    if (!reqRow) {
      throw new AppError('NOT_FOUND', 'Friend request not found.', 404);
    }
    if (String(reqRow.receiver_id) !== user.id) {
      throw new AppError('FORBIDDEN', 'Only the recipient can respond to this friend request.', 403);
    }
    if (String(reqRow.status) !== 'pending') {
      throw new AppError('CONFLICT', 'Friend request was already handled.', 409);
    }

    if (body.decision === 'accept') {
      const [a, b] = normalizePair(String(reqRow.sender_id), user.id);
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE friend_requests SET status = 'accepted', responded_at = datetime('now') WHERE id = ?`,
        ).bind(reqId),
        c.env.DB.prepare('INSERT OR IGNORE INTO friendships (user_a_id, user_b_id) VALUES (?, ?)').bind(a, b),
      ]);
      return c.json({ ok: true, status: 'accepted' });
    }

    await c.env.DB.prepare(
      `UPDATE friend_requests SET status = 'rejected', responded_at = datetime('now') WHERE id = ?`,
    )
      .bind(reqId)
      .run();
    return c.json({ ok: true, status: 'rejected' });
  });

  // Remove Friend
  router.delete('/friends/:friendUserId', requireAuth, async (c) => {
    const user = c.get('user')!;
    const [a, b] = normalizePair(user.id, c.req.param('friendUserId'));
    await c.env.DB.prepare('DELETE FROM friendships WHERE user_a_id = ? AND user_b_id = ?').bind(a, b).run();
    return c.json({ ok: true });
  });

  // Compare Progress Side-by-Side
  router.get('/friends/:friendUserId/compare', requireAuth, async (c) => {
    const user = c.get('user')!;
    const friendId = c.req.param('friendUserId');
    const [a, b] = normalizePair(user.id, friendId);
    const isFriend = await c.env.DB.prepare(
      'SELECT 1 as ok FROM friendships WHERE user_a_id = ? AND user_b_id = ?',
    )
      .bind(a, b)
      .first();
    if (!isFriend) {
      throw new AppError('FORBIDDEN', 'You can only compare progress with accepted friends.', 403);
    }

    const friendRow = await c.env.DB.prepare(
      `SELECT u.id, u.handle, u.handle_lower, u.display_name, cf.rating, cf.max_rating, cf.rank
       FROM users u LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
       WHERE u.id = ? AND u.status = 'active'`,
    )
      .bind(friendId)
      .first<Record<string, unknown>>();
    if (!friendRow) throw new AppError('NOT_FOUND', 'Friend not found.', 404);

    async function snapshotFor(handleLower: string, handle: string, rating: number | null, maxRating: number | null, rank: string | null) {
      const [solved, subs, ratings] = await Promise.all([
        getCachedSolvedProblems(c.env.DB, handleLower),
        getCachedSubmissions(c.env.DB, handleLower),
        getCachedRatingHistory(c.env.DB, handleLower),
      ]);
      const prob = computeProblemAnalytics(solved, subs);
      const cal = computeCalendarAnalytics({ solvedProblems: solved, submissions: subs, ratingHistory: ratings, timezone: 'UTC' });
      return {
        handle,
        rating,
        maxRating,
        rank,
        uniqueSolved: prob.uniqueSolvedCount,
        avgDifficulty: prob.avgSolvedDifficulty,
        upsolvedCount: prob.upsolvedCount,
        currentStreak: cal.currentStreak,
        longestStreak: cal.longestStreak,
        activeDaysLast30: cal.activeDaysLast30,
        contestsParticipated: ratings.length,
      };
    }

    const [meSnap, friendSnap] = await Promise.all([
      snapshotFor(user.handleLower, user.handle, user.rating ?? null, user.maxRating ?? null, user.rank ?? null),
      snapshotFor(
        String(friendRow.handle_lower),
        String(friendRow.handle),
        typeof friendRow.rating === 'number' ? friendRow.rating : null,
        typeof friendRow.max_rating === 'number' ? friendRow.max_rating : null,
        (friendRow.rank as string | null) ?? null,
      ),
    ]);

    return c.json({ me: meSnap, friend: friendSnap });
  });

  // Squads — List User's Squads & Public Squads
  router.get('/squads', requireAuth, async (c) => {
    const user = c.get('user')!;
    const [mine, discover] = await Promise.all([
      c.env.DB.prepare(
        `SELECT s.*, sm.role as my_role,
                (SELECT COUNT(*) FROM squad_members x WHERE x.squad_id = s.id) as member_count
         FROM squads s
         JOIN squad_members sm ON sm.squad_id = s.id AND sm.user_id = ?
         ORDER BY s.created_at DESC`,
      )
        .bind(user.id)
        .all<Record<string, unknown>>(),

      c.env.DB.prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM squad_members x WHERE x.squad_id = s.id) as member_count
         FROM squads s
         WHERE s.visibility = 'public'
           AND s.id NOT IN (SELECT squad_id FROM squad_members WHERE user_id = ?)
         ORDER BY member_count DESC
         LIMIT 20`,
      )
        .bind(user.id)
        .all<Record<string, unknown>>(),
    ]);

    const mapSquad = (r: Record<string, unknown>) => ({
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      description: String(r.description ?? ''),
      visibility: String(r.visibility),
      inviteCode: r.my_role ? String(r.invite_code) : undefined,
      weeklyGoalSolves: Number(r.weekly_goal_solves ?? 25),
      memberCount: Number(r.member_count ?? 1),
      myRole: (r.my_role as string | undefined) ?? null,
    });

    return c.json({
      mySquads: (mine.results ?? []).map(mapSquad),
      publicSquads: (discover.results ?? []).map(mapSquad),
    });
  });

  // Create Squad
  router.post('/squads', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createSquadSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid squad details', 400);
    }

    const squadId = generateUuid();
    const baseSlug = parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const slug = `${baseSlug || 'squad'}-${generateRandomToken(3).toLowerCase()}`;
    const inviteCode = generateRandomToken(6).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase();

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO squads (id, name, slug, description, owner_id, visibility, invite_code, weekly_goal_solves)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        squadId,
        parsed.data.name,
        slug,
        parsed.data.description,
        user.id,
        parsed.data.visibility,
        inviteCode,
        parsed.data.weeklyGoalSolves,
      ),
      c.env.DB.prepare(`INSERT INTO squad_members (squad_id, user_id, role) VALUES (?, ?, 'owner')`).bind(
        squadId,
        user.id,
      ),
    ]);

    return c.json(
      {
        squad: {
          id: squadId,
          name: parsed.data.name,
          slug,
          description: parsed.data.description,
          visibility: parsed.data.visibility,
          inviteCode,
          weeklyGoalSolves: parsed.data.weeklyGoalSolves,
          myRole: 'owner',
        },
      },
      201,
    );
  });

  // Join Squad by Invite Code
  router.post('/squads/join', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = joinSquadSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Valid inviteCode is required.', 400);
    }

    const squad = await c.env.DB.prepare('SELECT id, name FROM squads WHERE UPPER(invite_code) = UPPER(?)')
      .bind(parsed.data.inviteCode)
      .first<{ id: string; name: string }>();
    if (!squad) {
      throw new AppError('NOT_FOUND', 'Squad invite code not found.', 404);
    }

    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO squad_members (squad_id, user_id, role) VALUES (?, ?, 'member')`,
    )
      .bind(squad.id, user.id)
      .run();

    return c.json({ ok: true, squadId: squad.id, squadName: squad.name });
  });

  // Squad Profile, Shared Weekly Goal Progress & Squad Leaderboard
  router.get('/squads/:id', requireAuth, async (c) => {
    const user = c.get('user')!;
    const squadId = c.req.param('id');

    const squad = await c.env.DB.prepare('SELECT * FROM squads WHERE id = ?')
      .bind(squadId)
      .first<Record<string, unknown>>();
    if (!squad) throw new AppError('NOT_FOUND', 'Squad not found.', 404);

    const membership = await c.env.DB.prepare(
      'SELECT role FROM squad_members WHERE squad_id = ? AND user_id = ?',
    )
      .bind(squadId, user.id)
      .first<{ role: string }>();

    if (!membership && String(squad.visibility) !== 'public') {
      throw new AppError('FORBIDDEN', 'You do not have access to this private squad.', 403);
    }

    const { results: memberRows } = await c.env.DB.prepare(
      `SELECT sm.role, sm.joined_at, u.id, u.handle, u.handle_lower, u.display_name, cf.rating, cf.rank
       FROM squad_members sm
       JOIN users u ON u.id = sm.user_id
       LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
       WHERE sm.squad_id = ? AND u.status = 'active'`,
    )
      .bind(squadId)
      .all<Record<string, unknown>>();

    const leaderboard = [];
    let squadWeeklySolves = 0;

    for (const m of memberRows ?? []) {
      const telemetry = await computeUserWindowTelemetry(
        c.env.DB,
        String(m.handle_lower),
        typeof m.rating === 'number' ? m.rating : null,
        7,
      );
      squadWeeklySolves += telemetry.solvedInWindow;
      leaderboard.push({
        userId: String(m.id),
        handle: String(m.handle),
        displayName: String(m.display_name),
        role: String(m.role),
        rating: typeof m.rating === 'number' ? m.rating : null,
        rank: (m.rank as string | null) ?? null,
        weeklySolves: telemetry.solvedInWindow,
        activeDays7d: telemetry.activeDaysInWindow,
        ascentIndex: telemetry.ascentIndex,
        breakdown: telemetry.breakdown,
      });
    }

    leaderboard.sort((a, b) => b.ascentIndex - a.ascentIndex || (b.rating ?? 0) - (a.rating ?? 0));

    const weeklyGoal = Number(squad.weekly_goal_solves ?? 25);

    return c.json({
      squad: {
        id: String(squad.id),
        name: String(squad.name),
        description: String(squad.description ?? ''),
        visibility: String(squad.visibility),
        inviteCode: membership ? String(squad.invite_code) : undefined,
        myRole: membership?.role ?? null,
        weeklyGoalSolves: weeklyGoal,
        squadWeeklySolves,
        weeklyGoalPct: Math.min(100, Math.round((squadWeeklySolves / Math.max(1, weeklyGoal)) * 100)),
      },
      leaderboard,
    });
  });

  // Squad Member Role Management (STRICT: Owner-only!)
  router.patch('/squads/:id/members/:memberUserId', requireAuth, async (c) => {
    const user = c.get('user')!;
    const squadId = c.req.param('id');
    const targetUserId = c.req.param('memberUserId');

    const actor = await c.env.DB.prepare('SELECT role FROM squad_members WHERE squad_id = ? AND user_id = ?')
      .bind(squadId, user.id)
      .first<{ role: string }>();

    if (!actor || actor.role !== 'owner') {
      throw new AppError('FORBIDDEN', 'Only the squad owner can update member roles.', 403);
    }
    if (targetUserId === user.id) {
      throw new AppError('VALIDATION_ERROR', 'Owner cannot demote themselves.', 400);
    }

    const body = (await c.req.json().catch(() => null)) as { role?: string } | null;
    if (body?.role !== 'captain' && body?.role !== 'member') {
      throw new AppError('VALIDATION_ERROR', 'Role must be captain or member.', 400);
    }

    const res = await c.env.DB.prepare(
      'UPDATE squad_members SET role = ? WHERE squad_id = ? AND user_id = ?',
    )
      .bind(body.role, squadId, targetUserId)
      .run();
    if ((res.meta?.changes ?? 0) === 0) {
      throw new AppError('NOT_FOUND', 'Squad member not found.', 404);
    }

    return c.json({ ok: true, userId: targetUserId, role: body.role });
  });

  // Multi-Factor Fair Leaderboards (Friends, Weekly, Monthly, Squads, Skill Divisions)
  router.get('/leaderboards', optionalAuth, async (c) => {
    const scope = (c.req.query('scope') ?? 'weekly').toLowerCase();
    const divisionFilter = (c.req.query('division') ?? '').toLowerCase() as SkillDivision | '';
    const authUser = c.get('user');

    if (scope === 'squads') {
      const { results: squadRows } = await c.env.DB.prepare(
        `SELECT id, name, visibility, weekly_goal_solves FROM squads WHERE visibility = 'public' LIMIT 30`,
      ).all<Record<string, unknown>>();

      const rankedSquads = [];
      for (const s of squadRows ?? []) {
        const { results: members } = await c.env.DB.prepare(
          `SELECT u.handle_lower, cf.rating
           FROM squad_members sm
           JOIN users u ON u.id = sm.user_id
           LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
           WHERE sm.squad_id = ? AND u.status = 'active'`,
        )
          .bind(String(s.id))
          .all<Record<string, unknown>>();

        let totalIndex = 0;
        let totalSolves7d = 0;
        for (const m of members ?? []) {
          const t = await computeUserWindowTelemetry(
            c.env.DB,
            String(m.handle_lower),
            typeof m.rating === 'number' ? m.rating : null,
            7,
          );
          totalIndex += t.ascentIndex;
          totalSolves7d += t.solvedInWindow;
        }

        const count = Math.max(1, (members ?? []).length);
        rankedSquads.push({
          squadId: String(s.id),
          name: String(s.name),
          memberCount: (members ?? []).length,
          avgAscentIndex: Math.round(totalIndex / count),
          totalSolves7d,
        });
      }

      rankedSquads.sort((a, b) => b.avgAscentIndex - a.avgAscentIndex);
      return c.json({
        scope: 'squads',
        metricFormula: 'Average member Ascent Index (difficulty-weighted solves + active consistency + upsolves + contests)',
        entries: rankedSquads.map((item, idx) => ({ position: idx + 1, ...item })),
      });
    }

    const windowDays = scope === 'monthly' ? 30 : 7;
    let userRows: Record<string, unknown>[] = [];

    if (scope === 'friends') {
      if (!authUser) {
        throw new AppError('UNAUTHORIZED', 'Sign in to view the Friends leaderboard.', 401);
      }
      const { results } = await c.env.DB.prepare(
        `SELECT u.id, u.handle, u.handle_lower, u.display_name, cf.rating, cf.rank
         FROM users u
         LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
         WHERE u.status = 'active' AND (
           u.id = ? OR u.id IN (
             SELECT CASE WHEN user_a_id = ? THEN user_b_id ELSE user_a_id END
             FROM friendships WHERE user_a_id = ? OR user_b_id = ?
           )
         )`,
      )
        .bind(authUser.id, authUser.id, authUser.id, authUser.id)
        .all<Record<string, unknown>>();
      userRows = results ?? [];
    } else {
      const { results } = await c.env.DB.prepare(
        `SELECT u.id, u.handle, u.handle_lower, u.display_name, cf.rating, cf.rank
         FROM users u
         LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
         WHERE u.status = 'active' AND u.profile_visibility = 'public'
         LIMIT 100`,
      ).all<Record<string, unknown>>();
      userRows = results ?? [];
    }

    const entries = [];
    for (const u of userRows) {
      const rating = typeof u.rating === 'number' ? u.rating : null;
      const division = getSkillDivision(rating);
      if (scope === 'divisions' && divisionFilter && division.key !== divisionFilter) {
        continue;
      }
      const telemetry = await computeUserWindowTelemetry(c.env.DB, String(u.handle_lower), rating, windowDays);
      entries.push({
        userId: String(u.id),
        handle: String(u.handle),
        displayName: String(u.display_name),
        rating,
        rank: (u.rank as string | null) ?? null,
        division: division.key,
        divisionName: division.name,
        ascentIndex: telemetry.ascentIndex,
        solvedInWindow: telemetry.solvedInWindow,
        activeDaysInWindow: telemetry.activeDaysInWindow,
        breakdown: telemetry.breakdown,
      });
    }

    entries.sort((a, b) => b.ascentIndex - a.ascentIndex || (b.rating ?? 0) - (a.rating ?? 0));

    return c.json({
      scope,
      windowDays,
      metricFormula:
        'Ascent Index = Difficulty-Weighted Solves + Consistency Active Days (18/day) + Upsolves (15/ea) + Rated Contests (45/ea)',
      entries: entries.map((e, i) => ({ position: i + 1, ...e })),
    });
  });

  return router;
}
