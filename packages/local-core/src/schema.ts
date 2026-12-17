import { LIVING_ACHIEVEMENTS } from '@anodos/analytics';
import type { SqlExecutor } from './executor.js';

export const LOCAL_SCHEMA_VERSION = 5;

export const LOCAL_SCHEMA_DDL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS local_schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_accounts (
  handle_lower TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL,
  last_opened_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_handle TEXT,
  theme TEXT NOT NULL DEFAULT 'dark',
  locale TEXT NOT NULL DEFAULT 'en',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  sync_interval_minutes INTEGER NOT NULL DEFAULT 15,
  relay_fallback_enabled INTEGER NOT NULL DEFAULT 1,
  quiet_hours_start TEXT,
  quiet_hours_end TEXT,
  notify_daily_reminder INTEGER NOT NULL DEFAULT 1,
  notify_achievements INTEGER NOT NULL DEFAULT 1,
  ml_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_rate_limit_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_allowed_at_ms INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_catalog_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_synced_at_ms INTEGER NOT NULL DEFAULT 0,
  problem_count INTEGER NOT NULL DEFAULT 0,
  last_source TEXT NOT NULL DEFAULT 'none',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_sync_state (
  handle_lower TEXT PRIMARY KEY,
  profile_synced_at_ms INTEGER NOT NULL DEFAULT 0,
  rating_synced_at_ms INTEGER NOT NULL DEFAULT 0,
  submissions_synced_at_ms INTEGER NOT NULL DEFAULT 0,
  last_submission_id INTEGER NOT NULL DEFAULT 0,
  backfill_complete INTEGER NOT NULL DEFAULT 0,
  backfill_next_from INTEGER NOT NULL DEFAULT 1,
  pending_submission_ids_json TEXT NOT NULL DEFAULT '[]',
  last_source TEXT NOT NULL DEFAULT 'none',
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cf_profiles (
  handle_lower TEXT PRIMARY KEY,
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
  registration_time_seconds INTEGER,
  last_online_time_seconds INTEGER,
  last_synced_at TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'fresh'
);

CREATE TABLE IF NOT EXISTS cf_rating_history (
  handle_lower TEXT NOT NULL,
  contest_id INTEGER NOT NULL,
  contest_name TEXT NOT NULL,
  rank INTEGER NOT NULL,
  rating_update_time_seconds INTEGER NOT NULL,
  old_rating INTEGER NOT NULL,
  new_rating INTEGER NOT NULL,
  PRIMARY KEY (handle_lower, contest_id)
);
CREATE INDEX IF NOT EXISTS idx_local_cf_rating_time ON cf_rating_history(handle_lower, rating_update_time_seconds);

CREATE TABLE IF NOT EXISTS cf_submissions (
  cf_submission_id INTEGER PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  contest_id INTEGER,
  problem_index TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  verdict TEXT NOT NULL,
  programming_language TEXT NOT NULL DEFAULT '',
  creation_time_seconds INTEGER NOT NULL,
  participant_type TEXT NOT NULL DEFAULT 'PRACTICE'
);
CREATE INDEX IF NOT EXISTS idx_local_cf_sub_handle_time ON cf_submissions(handle_lower, creation_time_seconds DESC);
CREATE INDEX IF NOT EXISTS idx_local_cf_sub_handle_verdict ON cf_submissions(handle_lower, verdict);

CREATE TABLE IF NOT EXISTS cf_solved_problems (
  handle_lower TEXT NOT NULL,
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
  is_upsolve INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (handle_lower, problem_key)
);
CREATE INDEX IF NOT EXISTS idx_local_cf_solved_time ON cf_solved_problems(handle_lower, first_accepted_at DESC);

CREATE TABLE IF NOT EXISTS cf_problem_catalog (
  problem_key TEXT PRIMARY KEY,
  contest_id INTEGER NOT NULL,
  problem_index TEXT NOT NULL,
  name TEXT NOT NULL,
  rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  solved_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_catalog_rating ON cf_problem_catalog(rating);

CREATE TABLE IF NOT EXISTS cf_problem_tags (
  problem_key TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (problem_key, tag)
);
CREATE INDEX IF NOT EXISTS idx_local_problem_tags_tag ON cf_problem_tags(tag);

CREATE TABLE IF NOT EXISTS cf_contests (
  contest_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'CF',
  phase TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL,
  start_time_seconds INTEGER,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS training_goals (
  handle_lower TEXT PRIMARY KEY,
  target_rating INTEGER NOT NULL,
  daily_minutes INTEGER NOT NULL,
  training_days_json TEXT NOT NULL,
  weak_topics_json TEXT NOT NULL,
  preferred_min_rating INTEGER NOT NULL,
  preferred_max_rating INTEGER NOT NULL,
  contest_prep_goal TEXT NOT NULL DEFAULT '',
  weekly_solve_target INTEGER NOT NULL DEFAULT 10,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS training_plans (
  id TEXT PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  week_start_date TEXT NOT NULL,
  week_end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  summary_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_plans_handle ON training_plans(handle_lower, created_at DESC);

CREATE TABLE IF NOT EXISTS training_plan_items (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  day_index INTEGER NOT NULL,
  scheduled_date TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  item_type TEXT NOT NULL DEFAULT 'practice',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  completed_at TEXT,
  FOREIGN KEY (plan_id) REFERENCES training_plans(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_local_plan_items_plan ON training_plan_items(plan_id, day_index);

CREATE TABLE IF NOT EXISTS training_sessions (
  id TEXT PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  plan_id TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  started_at_ms INTEGER NOT NULL,
  target_duration_sec INTEGER NOT NULL,
  paused_at_ms INTEGER,
  total_paused_ms INTEGER NOT NULL DEFAULT 0,
  ended_at_ms INTEGER,
  problem_queue_json TEXT NOT NULL DEFAULT '[]',
  solved_keys_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_sessions_handle ON training_sessions(handle_lower, started_at_ms DESC);

CREATE TABLE IF NOT EXISTS saved_problems (
  handle_lower TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  saved_at TEXT NOT NULL,
  PRIMARY KEY (handle_lower, problem_key)
);

CREATE TABLE IF NOT EXISTS achievements (
  code TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_ar TEXT NOT NULL,
  description_en TEXT NOT NULL,
  description_ar TEXT NOT NULL,
  tier TEXT NOT NULL,
  icon_key TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  is_repeatable INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_achievements (
  handle_lower TEXT NOT NULL,
  achievement_code TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  progress_value INTEGER NOT NULL DEFAULT 0,
  is_featured INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (handle_lower, achievement_code),
  FOREIGN KEY (achievement_code) REFERENCES achievements(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS local_notifications (
  id TEXT PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_notifs_handle ON local_notifications(handle_lower, created_at DESC);
CREATE TABLE IF NOT EXISTS local_achievement_evaluations (handle_lower TEXT PRIMARY KEY);

CREATE TABLE IF NOT EXISTS ml_topic_mastery (
  handle_lower TEXT NOT NULL,
  tag TEXT NOT NULL,
  mastery_rating REAL NOT NULL,
  uncertainty REAL NOT NULL DEFAULT 180.0,
  half_life_days REAL NOT NULL DEFAULT 14.0,
  attempts_count INTEGER NOT NULL DEFAULT 0,
  solved_count INTEGER NOT NULL DEFAULT 0,
  last_event_sec INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (handle_lower, tag)
);

CREATE TABLE IF NOT EXISTS ml_feedback_events (
  id TEXT PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  problem_key TEXT NOT NULL,
  problem_rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  event_type TEXT NOT NULL,
  feature_vector_json TEXT NOT NULL DEFAULT '[]',
  outcome_label INTEGER,
  created_at_sec INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_ml_events_handle ON ml_feedback_events(handle_lower, created_at_sec DESC);

CREATE TABLE IF NOT EXISTS ml_model_state (
  handle_lower TEXT PRIMARY KEY,
  stage TEXT NOT NULL DEFAULT 'ML-0',
  weights_json TEXT NOT NULL DEFAULT '[]',
  bias REAL NOT NULL DEFAULT 0.0,
  alpha REAL NOT NULL DEFAULT 0.0,
  samples_trained INTEGER NOT NULL DEFAULT 0,
  positive_samples INTEGER NOT NULL DEFAULT 0,
  negative_samples INTEGER NOT NULL DEFAULT 0,
  baseline_log_loss REAL,
  ml_log_loss REAL,
  baseline_ndcg REAL,
  ml_ndcg REAL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ml_eval_history (
  id TEXT PRIMARY KEY,
  handle_lower TEXT NOT NULL,
  evaluated_at TEXT NOT NULL,
  train_size INTEGER NOT NULL,
  test_size INTEGER NOT NULL,
  baseline_metrics_json TEXT NOT NULL,
  ml_metrics_json TEXT NOT NULL,
  promoted INTEGER NOT NULL DEFAULT 0
);
`;

export const SEED_ACHIEVEMENTS_SQL = `
INSERT OR IGNORE INTO achievements (code, category, title_en, title_ar, description_en, description_ar, tier, icon_key, threshold, is_repeatable, sort_order) VALUES
('streak_3', 'consistency', 'First Sparks', 'الشرارة الأولى', 'Maintain a 3-day verified solving streak.', 'حافظ على سلسلة حلول موثقة لمدة 3 أيام متتالية.', 'bronze', 'flame_step', 3, 0, 10),
('streak_7', 'consistency', 'Ionian Cadence', 'الإيقاع الأيوني', 'Maintain a 7-day continuous solving streak.', 'حافظ على استمرارية الحل لمدة 7 أيام متتالية.', 'silver', 'flame_crest', 7, 0, 11),
('streak_30', 'consistency', 'Unbroken Ascent', 'صعود بلا انقطاع', 'Reach a 30-day verified solving streak.', 'حقق سلسلة استمرارية موثقة لمدة 30 يوماً.', 'gold', 'flame_apex', 30, 0, 12),
('active_days_100', 'consistency', 'Centurion Discipline', 'انضباط المائة يوم', 'Log at least one accepted solve on 100 distinct calendar days.', 'سجّل حلاً مقبولاً واحداً على الأقل في 100 يوم مختلف.', 'obsidian', 'calendar_pillar', 100, 0, 13),
('solved_10', 'solving', 'First Ascent', 'الصعود الأول', 'Solve 10 unique Codeforces problems.', 'احل 10 مسائل فريدة على Codeforces.', 'bronze', 'steps_10', 10, 0, 20),
('solved_50', 'solving', 'Steady Climber', 'متسلق ثابت', 'Solve 50 unique Codeforces problems.', 'احل 50 مسألة فريدة على Codeforces.', 'bronze', 'steps_50', 50, 0, 21),
('solved_150', 'solving', 'Algorithmic Builder', 'بنّاء الخوارزميات', 'Solve 150 unique Codeforces problems.', 'احل 150 مسألة فريدة على Codeforces.', 'silver', 'steps_150', 150, 0, 22),
('solved_500', 'solving', 'Polymath Solver', 'حلّال متمرّس', 'Solve 500 unique Codeforces problems.', 'احل 500 مسألة فريدة على Codeforces.', 'gold', 'steps_500', 500, 0, 23),
('solved_1000', 'solving', 'Mount Olympus', 'قمة أوليمبوس', 'Solve 1,000 unique Codeforces problems.', 'احل 1000 مسألة فريدة على Codeforces.', 'obsidian', 'steps_1000', 1000, 0, 24),
('diff_1200', 'difficulty', 'Pupil Threshold', 'عتبة المتعلم', 'Solve a problem rated 1200 or higher.', 'احل مسألة بتقييم صعوبة 1200 أو أعلى.', 'bronze', 'peak_1200', 1200, 0, 30),
('diff_1600', 'difficulty', 'Expert Horizon', 'أفق الخبير', 'Solve a problem rated 1600 or higher.', 'احل مسألة بتقييم صعوبة 1600 أو أعلى.', 'silver', 'peak_1600', 1600, 0, 31),
('diff_1900', 'difficulty', 'Candidate Summit', 'قمة المرشح', 'Solve a problem rated 1900 or higher.', 'احل مسألة بتقييم صعوبة 1900 أو أعلى.', 'gold', 'peak_1900', 1900, 0, 32),
('diff_2200', 'difficulty', 'Master Citadel', 'قلعة الأستاذ', 'Solve a problem rated 2200 or higher.', 'احل مسألة بتقييم صعوبة 2200 أو أعلى.', 'obsidian', 'peak_2200', 2200, 0, 33),
('topic_dp_20', 'topics', 'DP Architect', 'مهندس البرمجة الديناميكية', 'Solve 20 unique Dynamic Programming problems.', 'احل 20 مسألة فريدة في البرمجة الديناميكية.', 'silver', 'grid_dp', 20, 0, 40),
('topic_graphs_20', 'topics', 'Graph Navigator', 'ملاح الرسوم البيانية', 'Solve 20 unique Graph Theory problems.', 'احل 20 مسألة فريدة في نظرية الرسوم البيانية.', 'silver', 'nodes_graph', 20, 0, 41),
('topic_ds_20', 'topics', 'Structure Forger', 'صانع هياكل البيانات', 'Solve 20 unique Data Structures problems.', 'احل 20 مسألة فريدة في هياكل البيانات.', 'silver', 'tree_ds', 20, 0, 42),
('topic_math_20', 'topics', 'Euclidean Mind', 'عقل إقليدي', 'Solve 20 unique Math or Number Theory problems.', 'احل 20 مسألة فريدة في الرياضيات أو نظرية الأعداد.', 'silver', 'compass_math', 20, 0, 43),
('topic_breadth_8', 'topics', 'Versatile Strategist', 'استراتيجي متعدد المجالات', 'Solve at least 5 problems in 8 distinct algorithm topics.', 'احل 5 مسائل على الأقل في 8 موضوعات خوارزمية مختلفة.', 'gold', 'polyhedron_breadth', 8, 0, 44),
('contest_first', 'contests', 'Into The Arena', 'دخول الميدان', 'Complete your first rated Codeforces contest.', 'أكمل أول مسابقة مصنفة لك على Codeforces.', 'bronze', 'laurel_1', 1, 0, 50),
('contest_10', 'contests', 'Seasoned Competitor', 'متسابق متمرس', 'Participate in 10 rated Codeforces contests.', 'شارك في 10 مسابقات مصنفة على Codeforces.', 'silver', 'laurel_10', 10, 0, 51),
('contest_50', 'contests', 'Veteran Strategist', 'محارب قديم', 'Participate in 50 rated Codeforces contests.', 'شارك في 50 مسابقة مصنفة على Codeforces.', 'gold', 'laurel_50', 50, 0, 52),
('upsolve_15', 'contests', 'Relentless Upsolver', 'مثابر ما بعد المسابقة', 'Upsolve 15 problems from contests you competed in.', 'احل 15 مسألة بعد انتهاء المسابقات التي شاركت فيها.', 'silver', 'arrow_upsolve', 15, 0, 53),
('rating_gain_100', 'records', 'Breakthrough Surge', 'قفزة نوعية', 'Gain +100 or more rating in a single rated contest.', 'حقق زيادة +100 نقطة تقييم أو أكثر في مسابقة واحدة.', 'gold', 'surge_100', 100, 0, 60),
('daily_record_5', 'records', 'Deep Focus Day', 'يوم تركيز عميق', 'Solve 5 unique problems in a single calendar day.', 'احل 5 مسائل فريدة في يوم واحد.', 'silver', 'zenith_5', 5, 0, 61),
('first_try_25', 'records', 'Clean Precision', 'دقة متناهية', 'Solve 25 unique problems on the very first submission.', 'احل 25 مسألة فريدة من المحاولة الأولى.', 'gold', 'prism_precision', 25, 0, 62),
('social_first_friend', 'social', 'Ally Found', 'رفيق الصعود', 'Connect with your first friend on ANODOS.', 'أضف أول صديق لك على ANODOS.', 'bronze', 'link_ally', 1, 0, 70),
('social_arena_win_1', 'social', 'Arena Victor', 'منتصر الساحة', 'Win your first verified 1v1 Arena challenge.', 'فُز بأول تحدٍ فردي موثق في الساحة.', 'silver', 'shield_victor', 1, 0, 71),
('social_arena_win_10', 'social', 'Arena Champion', 'بطل الساحة', 'Win 10 verified 1v1 Arena challenges.', 'فُز في 10 تحديات فردية موثقة في الساحة.', 'obsidian', 'crown_champion', 10, 0, 72);
`;

export const LOCAL_SCHEMA_V2_MIGRATION_SQL = `
CREATE INDEX IF NOT EXISTS idx_local_cf_sub_handle_problem
  ON cf_submissions(handle_lower, problem_key, creation_time_seconds DESC);
CREATE INDEX IF NOT EXISTS idx_local_cf_sub_handle_contest
  ON cf_submissions(handle_lower, contest_id, creation_time_seconds ASC);
CREATE INDEX IF NOT EXISTS idx_local_cf_sub_handle_ptype
  ON cf_submissions(handle_lower, participant_type, contest_id);
CREATE INDEX IF NOT EXISTS idx_local_cf_solved_rating
  ON cf_solved_problems(handle_lower, problem_rating);
CREATE INDEX IF NOT EXISTS idx_local_catalog_rating_solved
  ON cf_problem_catalog(rating, solved_count DESC);
CREATE INDEX IF NOT EXISTS idx_local_catalog_contest
  ON cf_problem_catalog(contest_id, problem_index);

CREATE TABLE IF NOT EXISTS local_analytics_cache (
  handle_lower TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  data_fingerprint TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (handle_lower, cache_key)
);
CREATE INDEX IF NOT EXISTS idx_local_analytics_cache_handle
  ON local_analytics_cache(handle_lower);
`;

const ACHIEVEMENT_CHECKPOINT_DDL = `
CREATE TABLE IF NOT EXISTS local_achievement_checkpoints (
  handle_lower TEXT PRIMARY KEY, cursor_sec INTEGER NOT NULL, cursor_id INTEGER NOT NULL,
  complete INTEGER NOT NULL, history_dirty INTEGER NOT NULL DEFAULT 0, ratings_dirty INTEGER NOT NULL DEFAULT 0,
  progress_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cf_sub_problem_time
  ON cf_submissions(handle_lower, problem_key, creation_time_seconds, cf_submission_id);
CREATE INDEX IF NOT EXISTS idx_cf_sub_competition
  ON cf_submissions(handle_lower, contest_id, creation_time_seconds) WHERE participant_type = 'CONTESTANT';
CREATE TRIGGER IF NOT EXISTS achievement_history_insert AFTER INSERT ON cf_submissions
BEGIN
  UPDATE local_achievement_checkpoints SET history_dirty=1 WHERE handle_lower=NEW.handle_lower AND history_dirty=0
    AND ((NEW.creation_time_seconds,NEW.cf_submission_id) <= (cursor_sec,cursor_id)
      OR (NEW.verdict='OK' AND EXISTS (
        SELECT 1 FROM cf_submissions AS prior WHERE prior.handle_lower=NEW.handle_lower AND prior.problem_key=NEW.problem_key
          AND prior.verdict='OK' AND (prior.creation_time_seconds,prior.cf_submission_id) <= (cursor_sec,cursor_id)
      ) AND (
        (NEW.problem_rating IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM cf_submissions AS rated WHERE rated.handle_lower=NEW.handle_lower AND rated.problem_key=NEW.problem_key
            AND rated.verdict='OK' AND (rated.creation_time_seconds,rated.cf_submission_id) <= (cursor_sec,cursor_id)
            AND rated.problem_rating IS NOT NULL
        )) OR (NEW.tags_json <> '[]' AND NOT EXISTS (
          SELECT 1 FROM cf_submissions AS tagged WHERE tagged.handle_lower=NEW.handle_lower AND tagged.problem_key=NEW.problem_key
            AND tagged.verdict='OK' AND (tagged.creation_time_seconds,tagged.cf_submission_id) <= (cursor_sec,cursor_id)
            AND tagged.tags_json <> '[]'
        ))
      )));
END;
CREATE TRIGGER IF NOT EXISTS achievement_history_update AFTER UPDATE OF verdict,problem_rating,tags_json ON cf_submissions
WHEN OLD.verdict IS NOT NEW.verdict OR OLD.problem_rating IS NOT NEW.problem_rating OR OLD.tags_json IS NOT NEW.tags_json
BEGIN
  UPDATE local_achievement_checkpoints SET history_dirty=1 WHERE handle_lower=OLD.handle_lower AND history_dirty=0
    AND (OLD.creation_time_seconds,OLD.cf_submission_id) <= (cursor_sec,cursor_id);
END;
CREATE TRIGGER IF NOT EXISTS achievement_history_delete AFTER DELETE ON cf_submissions
BEGIN
  UPDATE local_achievement_checkpoints SET history_dirty=1 WHERE handle_lower=OLD.handle_lower AND history_dirty=0
    AND (OLD.creation_time_seconds,OLD.cf_submission_id) <= (cursor_sec,cursor_id);
END;
`;

export async function initializeLocalDatabase(sql: SqlExecutor): Promise<void> {
  await sql.exec(LOCAL_SCHEMA_DDL);
  await sql.exec(LOCAL_SCHEMA_V2_MIGRATION_SQL);
  await sql.exec(SEED_ACHIEVEMENTS_SQL);
  if (!await sql.get('SELECT 1 FROM local_schema_migrations WHERE version = 3')) {
    await sql.transaction(async () => {
      for (const [index, entry] of LIVING_ACHIEVEMENTS.entries()) {
        const [code, category, target, titleEn, titleAr, descriptionEn, descriptionAr] = entry;
        const tier = category === 'records' ? 'obsidian' : target >= 700 ? 'gold' : target >= 70 ? 'silver' : 'bronze';
        await sql.run(
          `INSERT INTO achievements (code, category, title_en, title_ar, description_en, description_ar, tier, icon_key, threshold, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET
             title_en=excluded.title_en, title_ar=excluded.title_ar, description_en=excluded.description_en,
             description_ar=excluded.description_ar, tier=excluded.tier, sort_order=excluded.sort_order`,
          [code, category, titleEn, titleAr, descriptionEn, descriptionAr, tier, code, target, index],
        );
      }
      await sql.run('INSERT OR IGNORE INTO local_schema_migrations (version,name,applied_at) VALUES (3,?,?)',
        ['003_living_achievements', new Date().toISOString()]);
    });
  }
  if (!await sql.get('SELECT 1 FROM local_schema_migrations WHERE version = 4')) {
    await sql.transaction(async () => {
      await sql.exec(ACHIEVEMENT_CHECKPOINT_DDL);
      await sql.run('INSERT OR IGNORE INTO local_schema_migrations (version,name,applied_at) VALUES (4,?,?)',
        ['004_incremental_achievements', new Date().toISOString()]);
    });
  }
  await sql.exec(`
    UPDATE achievements SET description_en='Solve 25 distinct problems in one local day.',description_ar='حلّ 25 مسألة مختلفة في يوم واحد حسب توقيتك.'
      WHERE code='exceptional_day_25' AND NOT EXISTS (SELECT 1 FROM local_schema_migrations WHERE version=5);
    CREATE TABLE IF NOT EXISTS coach_picks (
      id TEXT PRIMARY KEY, handle TEXT NOT NULL, problem TEXT NOT NULL,
      shown INTEGER NOT NULL, rating INTEGER, difficulty INTEGER NOT NULL,
      tags TEXT NOT NULL, features TEXT NOT NULL, model TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'recommended', attempts TEXT NOT NULL DEFAULT '[]',
      feedback TEXT, answered INTEGER
    );
    CREATE INDEX IF NOT EXISTS coach_history ON coach_picks(handle, shown DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS coach_active ON coach_picks(handle, problem)
      WHERE outcome IN ('recommended','attempted','unsolved');
    INSERT OR IGNORE INTO local_schema_migrations(version,name,applied_at)
      VALUES (5,'005_coach_picks',datetime('now'));
  `);
  const now = new Date().toISOString();
  await sql.run(
    `INSERT OR IGNORE INTO local_preferences (id, active_handle, theme, locale, timezone, updated_at)
     VALUES (1, NULL, 'dark', 'en', 'device', ?)`,
    [now],
  );
  await sql.run(
    `INSERT OR IGNORE INTO local_rate_limit_state (id, next_allowed_at_ms, updated_at)
     VALUES (1, 0, ?)`,
    [now],
  );
  await sql.run(
    `INSERT OR IGNORE INTO local_catalog_sync_state (id, last_synced_at_ms, problem_count, last_source, updated_at)
     VALUES (1, 0, 0, 'none', ?)`,
    [now],
  );
  await sql.run(
    `INSERT OR IGNORE INTO local_schema_migrations (version, name, applied_at)
     VALUES (1, '001_local_core_v2', ?)`,
    [now],
  );
  await sql.run(
    `INSERT OR IGNORE INTO local_schema_migrations (version, name, applied_at)
     VALUES (2, '002_perf_indexes_and_analytics_cache', ?)`,
    [now],
  );
}
