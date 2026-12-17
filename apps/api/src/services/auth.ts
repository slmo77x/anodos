import type { D1Database } from '@cloudflare/workers-types';
import {
  AppError,
  normalizeHandle,
  type ProfileVisibility,
  type UserPreferences,
  type UserRole,
  type UserSummary,
} from '@anodos/shared';
import { generateRandomToken, generateUuid, sha256Hex } from '../lib/crypto.js';

export interface AuthenticatedContextUser extends UserSummary {
  sessionId: string;
  handleLower: string;
  status: 'active' | 'suspended' | 'deleted';
}

export async function writeAuditLog(
  db: D1Database,
  params: {
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    ipHash?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_user_id, action, resource_type, resource_id, ip_hash, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      generateUuid(),
      params.actorUserId ?? null,
      params.action,
      params.resourceType,
      params.resourceId ?? null,
      params.ipHash ?? null,
      JSON.stringify(params.metadata ?? {}),
    )
    .run();
}

export async function getUserPreferences(db: D1Database, userId: string): Promise<UserPreferences> {
  let row = await db
    .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
    .bind(userId)
    .first<Record<string, unknown>>();

  if (!row) {
    await db.prepare('INSERT OR IGNORE INTO user_preferences (user_id) VALUES (?)').bind(userId).run();
    row = await db
      .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
      .bind(userId)
      .first<Record<string, unknown>>();
  }

  return {
    userId,
    theme: ((row?.theme as string) ?? 'dark') as UserPreferences['theme'],
    locale: ((row?.locale as string) ?? 'en') as UserPreferences['locale'],
    timezone: String(row?.timezone ?? 'UTC'),
    showRatingPublic: Number(row?.show_rating_public ?? 1) === 1,
    showActivityPublic: Number(row?.show_activity_public ?? 1) === 1,
    allowChallenges: Number(row?.allow_challenges ?? 1) === 1,
    notifyChallenges: Number(row?.notify_challenges ?? 1) === 1,
    notifyGoals: Number(row?.notify_goals ?? 1) === 1,
    notifyAchievements: Number(row?.notify_achievements ?? 1) === 1,
    notifyWeeklySummary: Number(row?.notify_weekly_summary ?? 1) === 1,
    notifyTrainingReminders: Number(row?.notify_training_reminders ?? 0) === 1,
    quietHoursStart: (row?.quiet_hours_start as string | null) ?? null,
    quietHoursEnd: (row?.quiet_hours_end as string | null) ?? null,
    expoPushToken: (row?.expo_push_token as string | null) ?? null,
  };
}

/**
 * Finds or provisions a verified ANODOS account bound to a Codeforces OIDC subject.
 * Prevents handle impersonation by matching on immutable (provider, provider_sub).
 */
export async function upsertVerifiedCodeforcesUser(
  db: D1Database,
  claims: { sub: string; handle: string; avatar?: string; rating?: number },
): Promise<UserSummary> {
  const handleLower = normalizeHandle(claims.handle);

  const existingIdentity = await db
    .prepare(
      `SELECT u.id, u.handle, u.display_name, u.role, u.status, u.profile_visibility, u.is_cf_verified
       FROM auth_identities ai
       JOIN users u ON u.id = ai.user_id
       WHERE ai.provider = 'codeforces_oidc' AND ai.provider_sub = ?`,
    )
    .bind(claims.sub)
    .first<Record<string, unknown>>();

  if (existingIdentity) {
    if (existingIdentity.status === 'suspended') {
      throw new AppError('FORBIDDEN', 'This account has been suspended by an administrator.', 403);
    }
    if (existingIdentity.status === 'deleted') {
      throw new AppError('FORBIDDEN', 'This account was previously deleted.', 403);
    }

    const userId = String(existingIdentity.id);
    // Sync updated handle if user renamed their official Codeforces handle
    if (String(existingIdentity.handle) !== claims.handle) {
      await db
        .prepare(
          `UPDATE users SET handle = ?, handle_lower = ?, is_cf_verified = 1, updated_at = datetime('now') WHERE id = ?`,
        )
        .bind(claims.handle, handleLower, userId)
        .run();
      await db
        .prepare(`UPDATE auth_identities SET cf_handle = ? WHERE provider = 'codeforces_oidc' AND provider_sub = ?`)
        .bind(claims.handle, claims.sub)
        .run();
    }

    await upsertMinimalCfProfile(db, claims);

    return {
      id: userId,
      handle: claims.handle,
      displayName: String(existingIdentity.display_name),
      role: String(existingIdentity.role) as UserRole,
      profileVisibility: String(existingIdentity.profile_visibility) as ProfileVisibility,
      isCfVerified: true,
      avatar: claims.avatar ?? null,
      rating: claims.rating ?? null,
    };
  }

  // Prevent impersonation: if another active user already holds this handle_lower without matching sub, reject conflict
  const handleCollision = await db
    .prepare(`SELECT id, status FROM users WHERE handle_lower = ?`)
    .bind(handleLower)
    .first<{ id: string; status: string }>();

  if (handleCollision && handleCollision.status === 'active') {
    throw new AppError(
      'CONFLICT',
      'This Codeforces handle is already linked to another verified ANODOS account.',
      409,
    );
  }

  const userId = generateUuid();
  const identityId = generateUuid();

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, handle, handle_lower, display_name, role, status, profile_visibility, is_cf_verified)
         VALUES (?, ?, ?, ?, 'user', 'active', 'public', 1)`,
      )
      .bind(userId, claims.handle, handleLower, claims.handle),
    db
      .prepare(
        `INSERT INTO auth_identities (id, user_id, provider, provider_sub, cf_handle)
         VALUES (?, ?, 'codeforces_oidc', ?, ?)`,
      )
      .bind(identityId, userId, claims.sub, claims.handle),
    db.prepare(`INSERT INTO user_preferences (user_id) VALUES (?)`).bind(userId),
  ]);

  await upsertMinimalCfProfile(db, claims);

  return {
    id: userId,
    handle: claims.handle,
    displayName: claims.handle,
    role: 'user',
    profileVisibility: 'public',
    isCfVerified: true,
    avatar: claims.avatar ?? null,
    rating: claims.rating ?? null,
  };
}

async function upsertMinimalCfProfile(
  db: D1Database,
  claims: { handle: string; avatar?: string; rating?: number },
): Promise<void> {
  const handleLower = normalizeHandle(claims.handle);
  await db
    .prepare(
      `INSERT INTO cf_profiles (handle_lower, handle, avatar, rating, sync_status)
       VALUES (?, ?, ?, ?, 'stale')
       ON CONFLICT(handle_lower) DO UPDATE SET
         handle = excluded.handle,
         avatar = COALESCE(excluded.avatar, cf_profiles.avatar),
         rating = COALESCE(excluded.rating, cf_profiles.rating)`,
    )
    .bind(handleLower, claims.handle, claims.avatar ?? null, claims.rating ?? null)
    .run();
}

export async function createUserSession(
  db: D1Database,
  userId: string,
  opts: { ttlDays?: number; deviceLabel?: string; ipHash?: string | null } = {},
): Promise<{ sessionId: string; token: string; expiresAt: string }> {
  const sessionId = generateUuid();
  const rawToken = `anodos_${generateRandomToken(32)}`;
  const tokenHash = await sha256Hex(rawToken);
  const ttlDays = Math.max(1, Math.min(90, opts.ttlDays ?? 30));
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();

  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, device_label, ip_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(sessionId, userId, tokenHash, opts.deviceLabel ?? 'ANODOS Client', opts.ipHash ?? null, expiresAt)
    .run();

  return { sessionId, token: rawToken, expiresAt };
}

export async function verifySessionBearerToken(
  db: D1Database,
  rawToken: string,
): Promise<AuthenticatedContextUser | null> {
  if (!rawToken || rawToken.length < 20) return null;
  const tokenHash = await sha256Hex(rawToken);

  const row = await db
    .prepare(
      `SELECT s.id as session_id, s.expires_at, s.revoked_at,
              u.id, u.handle, u.handle_lower, u.display_name, u.role, u.status, u.profile_visibility, u.is_cf_verified,
              cf.avatar, cf.rating, cf.max_rating, cf.rank
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN cf_profiles cf ON cf.handle_lower = u.handle_lower
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<Record<string, unknown>>();

  if (!row) return null;
  if (row.revoked_at) return null;
  if (Date.parse(String(row.expires_at)) <= Date.now()) return null;
  if (row.status !== 'active') return null;

  // Update last_seen_at asynchronously / best-effort
  await db
    .prepare(`UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?`)
    .bind(String(row.session_id))
    .run();

  return {
    sessionId: String(row.session_id),
    id: String(row.id),
    handle: String(row.handle),
    handleLower: String(row.handle_lower),
    displayName: String(row.display_name),
    role: String(row.role) as UserRole,
    status: String(row.status) as 'active' | 'suspended' | 'deleted',
    profileVisibility: String(row.profile_visibility) as ProfileVisibility,
    isCfVerified: Number(row.is_cf_verified) === 1,
    avatar: (row.avatar as string | null) ?? null,
    rating: typeof row.rating === 'number' ? row.rating : null,
    maxRating: typeof row.max_rating === 'number' ? row.max_rating : null,
    rank: (row.rank as string | null) ?? null,
  };
}
