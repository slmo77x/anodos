import { Hono } from 'hono';
import { AppError } from '@anodos/shared';
import { oidcExchangeSchema, oidcStartSchema, updatePreferencesSchema } from '@anodos/validation';
import type { Env } from '../env.js';
import type { AuthMiddlewareEnv } from '../middleware/auth.js';
import { requireAuth } from '../middleware/auth.js';
import {
  generateRandomToken,
  sha256Hex,
  verifyPkceS256,
} from '../lib/crypto.js';
import {
  buildCodeforcesAuthorizeUrl,
  exchangeCodeforcesOAuthCode,
  verifyCodeforcesIdToken,
} from '../services/oidc.js';
import {
  createUserSession,
  getUserPreferences,
  upsertVerifiedCodeforcesUser,
  writeAuditLog,
} from '../services/auth.js';

export interface AuthRouteOptions {
  oidcFetchFn?: typeof fetch;
}

export function createAuthRoutes(options: AuthRouteOptions = {}) {
  const router = new Hono<AuthMiddlewareEnv>();

  function getOidcConfig(env: Env) {
    const clientId = env.CF_OIDC_CLIENT_ID?.trim();
    const clientSecret = env.CF_OIDC_CLIENT_SECRET?.trim();
    const issuer = (env.CF_OIDC_ISSUER || 'https://codeforces.com').replace(/\/+$/, '');
    const apiPublicUrl = (env.API_PUBLIC_URL || 'http://localhost:8787').replace(/\/+$/, '');
    const callbackUri = `${apiPublicUrl}/api/v1/auth/oidc/callback`;
    return {
      configured: Boolean(clientId && clientSecret),
      clientId: clientId ?? '',
      clientSecret: clientSecret ?? '',
      issuer,
      callbackUri,
    };
  }

  // Public OIDC capability metadata (never reveals secrets)
  router.get('/status', (c) => {
    const cfg = getOidcConfig(c.env);
    return c.json({
      oidcConfigured: cfg.configured,
      issuer: cfg.issuer,
      callbackUri: cfg.callbackUri,
      supportedFlows: ['authorization_code_pkce_s256'],
      guestModeEnabled: true,
    });
  });

  // Step 1: Mobile initiates OIDC Authorization Code + PKCE S256
  router.post('/oidc/start', async (c) => {
    const cfg = getOidcConfig(c.env);
    if (!cfg.configured) {
      throw new AppError(
        'OIDC_NOT_CONFIGURED',
        'Codeforces OpenID Connect client credentials (CF_OIDC_CLIENT_ID, CF_OIDC_CLIENT_SECRET) are not configured on the backend yet. See docs/DEPLOYMENT.md.',
        503,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = oidcStartSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid OIDC start payload', 400);
    }

    const state = generateRandomToken(24);
    const nonce = generateRandomToken(24);
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const mobileRedirectUri =
      parsed.data.mobileRedirectUri ?? `${c.env.MOBILE_APP_SCHEME || 'anodos'}://auth/callback`;

    await c.env.DB.prepare(
      `INSERT INTO oauth_states (state, nonce, code_challenge, redirect_uri, mobile_redirect_uri, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(state, nonce, parsed.data.codeChallenge, cfg.callbackUri, mobileRedirectUri, expiresAt)
      .run();

    const authorizationUrl = buildCodeforcesAuthorizeUrl({
      issuer: cfg.issuer,
      clientId: cfg.clientId,
      redirectUri: cfg.callbackUri,
      state,
      nonce,
      codeChallenge: parsed.data.codeChallenge,
    });

    return c.json({
      authorizationUrl,
      state,
      expiresAt,
    });
  });

  // Step 2: Codeforces OAuth HTTPS Callback -> Verifies OIDC token & issues short-lived one-time mobile ticket
  router.get('/oidc/callback', async (c) => {
    const cfg = getOidcConfig(c.env);
    if (!cfg.configured) {
      throw new AppError('OIDC_NOT_CONFIGURED', 'OIDC credentials not configured.', 503);
    }

    const code = c.req.query('code');
    const state = c.req.query('state');
    const oauthError = c.req.query('error');

    if (oauthError) {
      throw new AppError('OIDC_VERIFICATION_FAILED', `Codeforces OAuth error: ${oauthError}`, 401);
    }
    if (!code || !state) {
      throw new AppError('VALIDATION_ERROR', 'Missing code or state parameter in OIDC callback.', 400);
    }

    const stateRow = await c.env.DB.prepare(
      `SELECT state, nonce, code_challenge, redirect_uri, mobile_redirect_uri, expires_at
       FROM oauth_states WHERE state = ?`,
    )
      .bind(state)
      .first<Record<string, unknown>>();

    if (!stateRow || Date.parse(String(stateRow.expires_at)) <= Date.now()) {
      throw new AppError('INVALID_STATE', 'OAuth state is invalid or expired. Please restart sign-in.', 400);
    }

    // Consume state immediately (single-use anti-CSRF / anti-replay)
    await c.env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run();

    // Exchange authorization code on backend using client_secret_post
    const tokenRes = await exchangeCodeforcesOAuthCode({
      issuer: cfg.issuer,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      code,
      redirectUri: String(stateRow.redirect_uri),
      fetchFn: options.oidcFetchFn,
    });

    // Verify HS256 cryptographic signature, iss, aud, exp, iat, nonce, sub, handle
    const claims = await verifyCodeforcesIdToken({
      idToken: tokenRes.idToken,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      expectedIssuer: cfg.issuer,
      expectedNonce: String(stateRow.nonce),
    });

    const user = await upsertVerifiedCodeforcesUser(c.env.DB, claims);

    // Issue one-time 3-minute PKCE-bound exchange ticket for mobile deep-link redirect
    const rawTicket = generateRandomToken(32);
    const ticketHash = await sha256Hex(rawTicket);
    const ticketExpires = new Date(Date.now() + 3 * 60_000).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO auth_exchange_tickets (ticket_hash, user_id, state, code_challenge, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(ticketHash, user.id, state, String(stateRow.code_challenge), ticketExpires)
      .run();

    await writeAuditLog(c.env.DB, {
      actorUserId: user.id,
      action: 'auth.oidc_verified',
      resourceType: 'user',
      resourceId: user.id,
      ipHash: c.get('ipHash'),
      metadata: { handle: user.handle, sub: claims.sub },
    });

    const mobileRedirect = String(stateRow.mobile_redirect_uri || `${c.env.MOBILE_APP_SCHEME || 'anodos'}://auth/callback`);
    const redirectUrl = new URL(mobileRedirect);
    redirectUrl.searchParams.set('ticket', rawTicket);
    redirectUrl.searchParams.set('state', state);

    if (c.req.header('accept')?.includes('application/json')) {
      return c.json({
        ticket: rawTicket,
        state,
        redirectUrl: redirectUrl.toString(),
      });
    }

    return c.redirect(redirectUrl.toString(), 302);
  });

  // Step 3: Mobile exchanges one-time ticket + PKCE codeVerifier for ANODOS opaque session token
  router.post('/oidc/exchange', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = oidcExchangeSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid exchange payload', 400);
    }

    if (!parsed.data.ticket) {
      throw new AppError('VALIDATION_ERROR', 'One-time exchange ticket is required.', 400);
    }

    const ticketHash = await sha256Hex(parsed.data.ticket);
    const ticketRow = await c.env.DB.prepare(
      `SELECT ticket_hash, user_id, state, code_challenge, expires_at, consumed_at
       FROM auth_exchange_tickets
       WHERE ticket_hash = ?`,
    )
      .bind(ticketHash)
      .first<Record<string, unknown>>();

    if (
      !ticketRow ||
      ticketRow.consumed_at ||
      Date.parse(String(ticketRow.expires_at)) <= Date.now() ||
      String(ticketRow.state) !== parsed.data.state
    ) {
      throw new AppError('UNAUTHORIZED', 'Exchange ticket is invalid, expired, or already used.', 401);
    }

    // Verify PKCE S256 proof-of-possession
    const pkceValid = await verifyPkceS256(parsed.data.codeVerifier, String(ticketRow.code_challenge));
    if (!pkceValid) {
      throw new AppError('UNAUTHORIZED', 'PKCE code_verifier verification failed.', 401);
    }

    // Mark ticket consumed atomically (anti-replay)
    const consumeRes = await c.env.DB.prepare(
      `UPDATE auth_exchange_tickets SET consumed_at = datetime('now')
       WHERE ticket_hash = ? AND consumed_at IS NULL`,
    )
      .bind(ticketHash)
      .run();

    if ((consumeRes.meta?.changes ?? 0) === 0) {
      throw new AppError('UNAUTHORIZED', 'Exchange ticket already consumed.', 401);
    }

    const userId = String(ticketRow.user_id);
    const userRow = await c.env.DB.prepare(
      `SELECT u.id, u.handle, u.display_name, u.role, u.status, u.profile_visibility, u.is_cf_verified,
              cf.avatar, cf.rating, cf.max_rating, cf.rank
       FROM users u
       LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
       WHERE u.id = ? AND u.status = 'active'`,
    )
      .bind(userId)
      .first<Record<string, unknown>>();

    if (!userRow) {
      throw new AppError('UNAUTHORIZED', 'User account is not active.', 401);
    }

    const ttlDays = Number(c.env.SESSION_TTL_DAYS ?? '30');
    const session = await createUserSession(c.env.DB, userId, {
      ttlDays: Number.isFinite(ttlDays) ? ttlDays : 30,
      deviceLabel: parsed.data.deviceLabel,
      ipHash: c.get('ipHash'),
    });

    const preferences = await getUserPreferences(c.env.DB, userId);

    await writeAuditLog(c.env.DB, {
      actorUserId: userId,
      action: 'auth.session_created',
      resourceType: 'session',
      resourceId: session.sessionId,
      ipHash: c.get('ipHash'),
      metadata: { deviceLabel: parsed.data.deviceLabel ?? 'ANODOS Client' },
    });

    return c.json({
      token: session.token,
      sessionId: session.sessionId,
      expiresAt: session.expiresAt,
      user: {
        id: String(userRow.id),
        handle: String(userRow.handle),
        displayName: String(userRow.display_name),
        role: String(userRow.role),
        profileVisibility: String(userRow.profile_visibility),
        isCfVerified: Number(userRow.is_cf_verified) === 1,
        avatar: (userRow.avatar as string | null) ?? null,
        rating: typeof userRow.rating === 'number' ? userRow.rating : null,
        maxRating: typeof userRow.max_rating === 'number' ? userRow.max_rating : null,
        rank: (userRow.rank as string | null) ?? null,
      },
      preferences,
    });
  });

  // Current authenticated user, preferences & active sessions
  router.get('/me', requireAuth, async (c) => {
    const user = c.get('user')!;
    const preferences = await getUserPreferences(c.env.DB, user.id);
    const { results } = await c.env.DB.prepare(
      `SELECT id, device_label, created_at, expires_at, last_seen_at
       FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > datetime('now')
       ORDER BY last_seen_at DESC`,
    )
      .bind(user.id)
      .all<Record<string, unknown>>();

    return c.json({
      user,
      preferences,
      sessions: (results ?? []).map((s) => ({
        id: String(s.id),
        deviceLabel: String(s.device_label ?? 'ANODOS Client'),
        createdAt: String(s.created_at),
        expiresAt: String(s.expires_at),
        lastSeenAt: String(s.last_seen_at),
        isCurrent: String(s.id) === user.sessionId,
      })),
    });
  });

  // Update Preferences & Privacy
  router.patch('/preferences', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = updatePreferencesSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid preferences', 400);
    }

    const d = parsed.data;
    if (d.displayName !== undefined || d.profileVisibility !== undefined) {
      await c.env.DB.prepare(
        `UPDATE users
         SET display_name = COALESCE(?, display_name),
             profile_visibility = COALESCE(?, profile_visibility),
             updated_at = datetime('now')
         WHERE id = ?`,
      )
        .bind(d.displayName ?? null, d.profileVisibility ?? null, user.id)
        .run();
    }

    await c.env.DB.prepare('INSERT OR IGNORE INTO user_preferences (user_id) VALUES (?)').bind(user.id).run();

    const toBit = (v: boolean | undefined) => (v === undefined ? null : v ? 1 : 0);
    await c.env.DB.prepare(
      `UPDATE user_preferences
       SET theme = COALESCE(?, theme),
           locale = COALESCE(?, locale),
           timezone = COALESCE(?, timezone),
           show_rating_public = COALESCE(?, show_rating_public),
           show_activity_public = COALESCE(?, show_activity_public),
           allow_challenges = COALESCE(?, allow_challenges),
           notify_challenges = COALESCE(?, notify_challenges),
           notify_goals = COALESCE(?, notify_goals),
           notify_achievements = COALESCE(?, notify_achievements),
           notify_weekly_summary = COALESCE(?, notify_weekly_summary),
           notify_training_reminders = COALESCE(?, notify_training_reminders),
           quiet_hours_start = CASE WHEN ? = 1 THEN ? ELSE quiet_hours_start END,
           quiet_hours_end = CASE WHEN ? = 1 THEN ? ELSE quiet_hours_end END,
           expo_push_token = CASE WHEN ? = 1 THEN ? ELSE expo_push_token END,
           updated_at = datetime('now')
       WHERE user_id = ?`,
    )
      .bind(
        d.theme ?? null,
        d.locale ?? null,
        d.timezone ?? null,
        toBit(d.showRatingPublic),
        toBit(d.showActivityPublic),
        toBit(d.allowChallenges),
        toBit(d.notifyChallenges),
        toBit(d.notifyGoals),
        toBit(d.notifyAchievements),
        toBit(d.notifyWeeklySummary),
        toBit(d.notifyTrainingReminders),
        d.quietHoursStart !== undefined ? 1 : 0,
        d.quietHoursStart ?? null,
        d.quietHoursEnd !== undefined ? 1 : 0,
        d.quietHoursEnd ?? null,
        d.expoPushToken !== undefined ? 1 : 0,
        d.expoPushToken ?? null,
        user.id,
      )
      .run();

    const updated = await getUserPreferences(c.env.DB, user.id);
    return c.json({ preferences: updated });
  });

  // Logout (revoke current session)
  router.post('/logout', requireAuth, async (c) => {
    const user = c.get('user')!;
    await c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE id = ? AND user_id = ?`)
      .bind(user.sessionId, user.id)
      .run();
    await writeAuditLog(c.env.DB, {
      actorUserId: user.id,
      action: 'auth.logout',
      resourceType: 'session',
      resourceId: user.sessionId,
      ipHash: c.get('ipHash'),
    });
    return c.json({ ok: true });
  });

  // Revoke all sessions
  router.post('/sessions/revoke-all', requireAuth, async (c) => {
    const user = c.get('user')!;
    const res = await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`,
    )
      .bind(user.id)
      .run();
    await writeAuditLog(c.env.DB, {
      actorUserId: user.id,
      action: 'auth.sessions_revoked_all',
      resourceType: 'user',
      resourceId: user.id,
      ipHash: c.get('ipHash'),
      metadata: { count: res.meta?.changes ?? 0 },
    });
    return c.json({ ok: true, revokedCount: res.meta?.changes ?? 0 });
  });

  // Revoke one specific session (strictly owned by caller — IDOR protected)
  router.delete('/sessions/:sessionId', requireAuth, async (c) => {
    const user = c.get('user')!;
    const targetId = c.req.param('sessionId');
    const res = await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = datetime('now') WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
    )
      .bind(targetId, user.id)
      .run();
    if ((res.meta?.changes ?? 0) === 0) {
      throw new AppError('NOT_FOUND', 'Session not found.', 404);
    }
    return c.json({ ok: true });
  });

  // Data Export (Privacy right to portability)
  router.get('/export', requireAuth, async (c) => {
    const user = c.get('user')!;
    const [preferences, goals, plans, sessions, savedProblems, achievements, notifications] = await Promise.all([
      getUserPreferences(c.env.DB, user.id),
      c.env.DB.prepare('SELECT * FROM training_goals WHERE user_id = ?').bind(user.id).all(),
      c.env.DB.prepare('SELECT * FROM training_plans WHERE user_id = ?').bind(user.id).all(),
      c.env.DB.prepare('SELECT * FROM training_sessions WHERE user_id = ?').bind(user.id).all(),
      c.env.DB.prepare('SELECT * FROM saved_problems WHERE user_id = ?').bind(user.id).all(),
      c.env.DB.prepare('SELECT * FROM user_achievements WHERE user_id = ?').bind(user.id).all(),
      c.env.DB.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 200').bind(user.id).all(),
    ]);

    await writeAuditLog(c.env.DB, {
      actorUserId: user.id,
      action: 'account.data_exported',
      resourceType: 'user',
      resourceId: user.id,
      ipHash: c.get('ipHash'),
    });

    return c.json({
      exportedAt: new Date().toISOString(),
      account: {
        id: user.id,
        handle: user.handle,
        displayName: user.displayName,
        profileVisibility: user.profileVisibility,
        isCfVerified: user.isCfVerified,
      },
      preferences,
      trainingGoals: goals.results ?? [],
      trainingPlans: plans.results ?? [],
      trainingSessions: sessions.results ?? [],
      savedProblems: savedProblems.results ?? [],
      achievements: achievements.results ?? [],
      notifications: notifications.results ?? [],
    });
  });

  // Disconnect Codeforces OIDC Link
  router.post('/disconnect-cf', requireAuth, async (c) => {
    const user = c.get('user')!;
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM auth_identities WHERE user_id = ? AND provider = 'codeforces_oidc'`).bind(user.id),
      c.env.DB.prepare(`UPDATE users SET is_cf_verified = 0, updated_at = datetime('now') WHERE id = ?`).bind(user.id),
      c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).bind(user.id),
    ]);
    await writeAuditLog(c.env.DB, {
      actorUserId: user.id,
      action: 'account.codeforces_disconnected',
      resourceType: 'user',
      resourceId: user.id,
      ipHash: c.get('ipHash'),
    });
    return c.json({ ok: true, message: 'Codeforces identity unlinked and all sessions revoked.' });
  });

  // Delete Account (Cascade personal data & revoke sessions)
  router.delete('/account', requireAuth, async (c) => {
    const user = c.get('user')!;
    await writeAuditLog(c.env.DB, {
      actorUserId: user.id,
      action: 'account.deleted',
      resourceType: 'user',
      resourceId: user.id,
      ipHash: c.get('ipHash'),
      metadata: { handle: user.handle },
    });
    await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
    return c.json({ ok: true, deleted: true });
  });

  return router;
}
