-- ANODOS D1 Initial Production Schema
-- Migration 0001: Complete relational schema with integrity constraints, FKs, and query indexes.

PRAGMA foreign_keys = ON;

-- 1. Core Users
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  handle TEXT NOT NULL,
  handle_lower TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'moderator', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  profile_visibility TEXT NOT NULL DEFAULT 'public' CHECK (profile_visibility IN ('public', 'friends', 'private')),
  is_cf_verified INTEGER NOT NULL DEFAULT 0 CHECK (is_cf_verified IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_status_role ON users(status, role);

-- 2. External Auth Identities (Codeforces OpenID Connect)
CREATE TABLE IF NOT EXISTS auth_identities (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('codeforces_oidc')),
  provider_sub TEXT NOT NULL,
  cf_handle TEXT NOT NULL,
  linked_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, provider_sub)
);
CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id);

-- 3. Short-Lived OAuth PKCE States
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY NOT NULL,
  nonce TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  mobile_redirect_uri TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

-- 4. One-Time Exchange Tickets (HTTPS callback -> Mobile Deep Link)
CREATE TABLE IF NOT EXISTS auth_exchange_tickets (
  ticket_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_tickets_expires ON auth_exchange_tickets(expires_at);

-- 5. User Sessions (Opaque Hashed Bearer Tokens)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 6. User Preferences & Notification Settings
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('system', 'dark', 'light')),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ar')),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  show_rating_public INTEGER NOT NULL DEFAULT 1 CHECK (show_rating_public IN (0, 1)),
  show_activity_public INTEGER NOT NULL DEFAULT 1 CHECK (show_activity_public IN (0, 1)),
  allow_challenges INTEGER NOT NULL DEFAULT 1 CHECK (allow_challenges IN (0, 1)),
  notify_challenges INTEGER NOT NULL DEFAULT 1 CHECK (notify_challenges IN (0, 1)),
  notify_goals INTEGER NOT NULL DEFAULT 1 CHECK (notify_goals IN (0, 1)),
  notify_achievements INTEGER NOT NULL DEFAULT 1 CHECK (notify_achievements IN (0, 1)),
  notify_weekly_summary INTEGER NOT NULL DEFAULT 1 CHECK (notify_weekly_summary IN (0, 1)),
  notify_training_reminders INTEGER NOT NULL DEFAULT 0 CHECK (notify_training_reminders IN (0, 1)),
  quiet_hours_start TEXT,
  quiet_hours_end TEXT,
  expo_push_token TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 7. Codeforces Public Profiles Cache
CREATE TABLE IF NOT EXISTS cf_profiles (
  handle_lower TEXT PRIMARY KEY NOT NULL,
  handle TEXT NOT NULL,
  avatar TEXT,
  title_photo TEXT,
  rating INTEGER,
  max_rating INTEGER,
  rank TEXT,
  max_rank TEXT,
  contribution INTEGER NOT NULL DEFAULT 0,
  friend_of_count INTEGER NOT NULL DEFAULT 0,
  organization TEXT,
  country TEXT,
  city TEXT,
  registration_time INTEGER,
  last_online_time INTEGER,
  last_synced_at TEXT,
  last_submission_id INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'stale' CHECK (sync_status IN ('fresh', 'stale', 'syncing', 'error')),
  last_error TEXT
);

-- 8. Cached Codeforces Submissions
CREATE TABLE IF NOT EXISTS cf_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle_lower TEXT NOT NULL REFERENCES cf_profiles(handle_lower) ON DELETE CASCADE,
  cf_submission_id INTEGER NOT NULL,
  contest_id INTEGER,
  problem_index TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  verdict TEXT NOT NULL,
  programming_language TEXT NOT NULL DEFAULT '',
  creation_time INTEGER NOT NULL,
  participant_type TEXT NOT NULL DEFAULT 'PRACTICE',
  UNIQUE(handle_lower, cf_submission_id)
);
CREATE INDEX IF NOT EXISTS idx_cf_subs_handle_time ON cf_submissions(handle_lower, creation_time DESC);
CREATE INDEX IF NOT EXISTS idx_cf_subs_handle_problem ON cf_submissions(handle_lower, problem_key, verdict);

-- 9. Deduplicated Unique Solved Problems per Handle
CREATE TABLE IF NOT EXISTS cf_solved_problems (
  handle_lower TEXT NOT NULL REFERENCES cf_profiles(handle_lower) ON DELETE CASCADE,
  problem_key TEXT NOT NULL,
  contest_id INTEGER,
  problem_index TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  first_accepted_at INTEGER NOT NULL,
  first_submission_id INTEGER NOT NULL,
  attempts_before_ac INTEGER NOT NULL DEFAULT 0,
  total_attempts INTEGER NOT NULL DEFAULT 1,
  is_upsolve INTEGER NOT NULL DEFAULT 0 CHECK (is_upsolve IN (0, 1)),
  PRIMARY KEY (handle_lower, problem_key)
);
CREATE INDEX IF NOT EXISTS idx_cf_solved_handle_time ON cf_solved_problems(handle_lower, first_accepted_at DESC);
CREATE INDEX IF NOT EXISTS idx_cf_solved_handle_rating ON cf_solved_problems(handle_lower, problem_rating);

-- 10. Official Rating History
CREATE TABLE IF NOT EXISTS cf_rating_history (
  handle_lower TEXT NOT NULL REFERENCES cf_profiles(handle_lower) ON DELETE CASCADE,
  contest_id INTEGER NOT NULL,
  contest_name TEXT NOT NULL,
  rank INTEGER NOT NULL,
  rating_update_time INTEGER NOT NULL,
  old_rating INTEGER NOT NULL,
  new_rating INTEGER NOT NULL,
  PRIMARY KEY (handle_lower, contest_id)
);
CREATE INDEX IF NOT EXISTS idx_cf_rating_handle_time ON cf_rating_history(handle_lower, rating_update_time ASC);

-- 11. Codeforces Problemset Catalog
CREATE TABLE IF NOT EXISTS cf_problem_catalog (
  problem_key TEXT PRIMARY KEY NOT NULL,
  contest_id INTEGER NOT NULL,
  problem_index TEXT NOT NULL,
  name TEXT NOT NULL,
  rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  solved_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cf_catalog_rating ON cf_problem_catalog(rating, solved_count DESC);

-- 12. Codeforces Contests Directory
CREATE TABLE IF NOT EXISTS cf_contests (
  contest_id INTEGER PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  phase TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL,
  start_time_seconds INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cf_contests_phase_start ON cf_contests(phase, start_time_seconds DESC);

-- 13. Precomputed Timezone-Aware Activity Aggregates
CREATE TABLE IF NOT EXISTS activity_aggregates (
  handle_lower TEXT NOT NULL REFERENCES cf_profiles(handle_lower) ON DELETE CASCADE,
  timezone TEXT NOT NULL,
  local_date TEXT NOT NULL,
  unique_solved_count INTEGER NOT NULL DEFAULT 0,
  submissions_count INTEGER NOT NULL DEFAULT 0,
  accepted_count INTEGER NOT NULL DEFAULT 0,
  contests_count INTEGER NOT NULL DEFAULT 0,
  avg_difficulty REAL,
  PRIMARY KEY (handle_lower, timezone, local_date)
);

-- 14. Training Goals
CREATE TABLE IF NOT EXISTS training_goals (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_rating INTEGER NOT NULL,
  daily_minutes INTEGER NOT NULL,
  training_days_json TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  weak_topics_json TEXT NOT NULL DEFAULT '[]',
  preferred_min_rating INTEGER NOT NULL,
  preferred_max_rating INTEGER NOT NULL,
  contest_prep_goal TEXT NOT NULL DEFAULT '',
  weekly_solve_target INTEGER NOT NULL DEFAULT 10,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_training_goals_user_active ON training_goals(user_id, is_active);

-- 15. Weekly Training Plans
CREATE TABLE IF NOT EXISTS training_plans (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id TEXT REFERENCES training_goals(id) ON DELETE SET NULL,
  week_start_date TEXT NOT NULL,
  week_end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  summary_note TEXT NOT NULL DEFAULT '',
  completed_items INTEGER NOT NULL DEFAULT 0,
  total_items INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_training_plans_user_week ON training_plans(user_id, week_start_date DESC);

-- 16. Training Plan Daily Mission Items
CREATE TABLE IF NOT EXISTS training_plan_items (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL REFERENCES training_plans(id) ON DELETE CASCADE,
  day_index INTEGER NOT NULL CHECK (day_index BETWEEN 0 AND 6),
  scheduled_date TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  item_type TEXT NOT NULL CHECK (item_type IN ('mission', 'review', 'stretch')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'skipped')),
  verified_submission_id INTEGER,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_plan_items_plan_day ON training_plan_items(plan_id, day_index);

-- 17. Practice Sessions (Background-Resilient Timestamp State Machine)
CREATE TABLE IF NOT EXISTS training_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT REFERENCES training_plans(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  target_duration_sec INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'abandoned')),
  started_at_ms INTEGER NOT NULL,
  paused_at_ms INTEGER,
  total_paused_ms INTEGER NOT NULL DEFAULT 0,
  ended_at_ms INTEGER,
  recorded_duration_sec INTEGER NOT NULL DEFAULT 0,
  problem_queue_json TEXT NOT NULL DEFAULT '[]',
  solved_keys_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  summary_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_training_sessions_user ON training_sessions(user_id, created_at DESC);

-- 18. Saved / Bookmarked Problems
CREATE TABLE IF NOT EXISTS saved_problems (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, problem_key)
);

-- 19. Smart Problem Recommendations Log
CREATE TABLE IF NOT EXISTS recommendations (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  score REAL NOT NULL,
  reason_code TEXT NOT NULL,
  reason_text TEXT NOT NULL,
  topic_focus TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'dismissed', 'solved')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recs_user_status ON recommendations(user_id, status, score DESC);

-- 20. Friend Requests
CREATE TABLE IF NOT EXISTS friend_requests (
  id TEXT PRIMARY KEY NOT NULL,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  CHECK (sender_id != receiver_id),
  UNIQUE(sender_id, receiver_id)
);
CREATE INDEX IF NOT EXISTS idx_friend_req_receiver ON friend_requests(receiver_id, status);

-- 21. Canonical Undirected Friendships (user_a_id < user_b_id)
CREATE TABLE IF NOT EXISTS friendships (
  user_a_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (user_a_id < user_b_id),
  PRIMARY KEY (user_a_id, user_b_id)
);
CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships(user_b_id);

-- 22. Squads
CREATE TABLE IF NOT EXISTS squads (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'invite_only' CHECK (visibility IN ('public', 'invite_only')),
  invite_code TEXT NOT NULL UNIQUE,
  weekly_goal_solves INTEGER NOT NULL DEFAULT 25,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 23. Squad Memberships
CREATE TABLE IF NOT EXISTS squad_members (
  squad_id TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'captain', 'member')),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (squad_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_squad_members_user ON squad_members(user_id);

-- 24. Arena Challenges (Server-Authoritative Match State)
CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY NOT NULL,
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  squad_id TEXT REFERENCES squads(id) ON DELETE SET NULL,
  mode TEXT NOT NULL DEFAULT '1v1' CHECK (mode IN ('1v1', 'squad')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'completed', 'declined', 'cancelled', 'expired')),
  difficulty_min INTEGER NOT NULL,
  difficulty_max INTEGER NOT NULL,
  topics_json TEXT NOT NULL DEFAULT '[]',
  problem_count INTEGER NOT NULL CHECK (problem_count BETWEEN 1 AND 6),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 240),
  started_at INTEGER,
  ends_at INTEGER,
  completed_at INTEGER,
  winner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  is_draw INTEGER NOT NULL DEFAULT 0 CHECK (is_draw IN (0, 1)),
  rematch_of_id TEXT REFERENCES challenges(id) ON DELETE SET NULL,
  fairness_note TEXT NOT NULL DEFAULT 'Verified via official Codeforces accepted submissions created within the match window. Does not guarantee independent authorship.',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_challenges_status_ends ON challenges(status, ends_at);

-- 25. Challenge Participants
CREATE TABLE IF NOT EXISTS challenge_participants (
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cf_handle_lower TEXT NOT NULL,
  invitation_status TEXT NOT NULL DEFAULT 'pending' CHECK (invitation_status IN ('pending', 'accepted', 'declined')),
  joined_at TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  solved_count INTEGER NOT NULL DEFAULT 0,
  penalty_seconds INTEGER NOT NULL DEFAULT 0,
  last_verified_at TEXT,
  PRIMARY KEY (challenge_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_challenge_part_user ON challenge_participants(user_id, invitation_status);

-- 26. Challenge Allowed Problems
CREATE TABLE IF NOT EXISTS challenge_problems (
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  problem_key TEXT NOT NULL,
  problem_order INTEGER NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  base_points INTEGER NOT NULL DEFAULT 100,
  PRIMARY KEY (challenge_id, problem_key)
);

-- 27. Challenge Verified Solve Results
CREATE TABLE IF NOT EXISTS challenge_results (
  id TEXT PRIMARY KEY NOT NULL,
  challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_key TEXT NOT NULL,
  cf_submission_id INTEGER NOT NULL,
  accepted_at INTEGER NOT NULL,
  wrong_attempts INTEGER NOT NULL DEFAULT 0,
  points_awarded INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(challenge_id, user_id, problem_key)
);

-- 28. Achievements Catalog
CREATE TABLE IF NOT EXISTS achievements (
  code TEXT PRIMARY KEY NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('consistency', 'solving', 'difficulty', 'topics', 'contests', 'records', 'social')),
  title_en TEXT NOT NULL,
  title_ar TEXT NOT NULL,
  description_en TEXT NOT NULL,
  description_ar TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('bronze', 'silver', 'gold', 'obsidian')),
  icon_key TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  is_repeatable INTEGER NOT NULL DEFAULT 0 CHECK (is_repeatable IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- 29. User Achievements Progress & Unlocks (Idempotent via UNIQUE)
CREATE TABLE IF NOT EXISTS user_achievements (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_code TEXT NOT NULL REFERENCES achievements(code) ON DELETE CASCADE,
  progress_value INTEGER NOT NULL DEFAULT 0,
  target_value INTEGER NOT NULL,
  unlocked_at TEXT,
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, achievement_code)
);
CREATE INDEX IF NOT EXISTS idx_user_achievements_user ON user_achievements(user_id, unlocked_at);

-- 30. In-App & Push Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('challenge_invite', 'challenge_result', 'goal_complete', 'weekly_summary', 'achievement_unlock', 'training_reminder', 'friend_request', 'squad_invite', 'system')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read_at, created_at DESC);

-- 31. Background Sync Jobs Telemetry
CREATE TABLE IF NOT EXISTS sync_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  job_type TEXT NOT NULL CHECK (job_type IN ('profile_sync', 'catalog_sync', 'contest_sync', 'challenge_verify', 'weekly_digest')),
  target_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  finished_at TEXT,
  items_synced INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sync_jobs_status_created ON sync_jobs(status, created_at DESC);

-- 32. Abuse & Moderation Reports
CREATE TABLE IF NOT EXISTS abuse_reports (
  id TEXT PRIMARY KEY NOT NULL,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'challenge', 'squad')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_abuse_reports_status ON abuse_reports(status, created_at DESC);

-- 33. Service Configuration (Admin Managed)
CREATE TABLE IF NOT EXISTS service_config (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 34. Immutable Security & Operations Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  ip_hash TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id, created_at DESC);

-- 35. API Cache Layer (D1-backed Edge Cache)
CREATE TABLE IF NOT EXISTS api_cache (
  cache_key TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  etag TEXT,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_cache_expires ON api_cache(expires_at);

-- 36. Centralized Conservative Codeforces Rate-Limit Coordinator
CREATE TABLE IF NOT EXISTS cf_rate_limit_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_allowed_at_ms INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO cf_rate_limit_state (id, next_allowed_at_ms) VALUES (1, 0);
