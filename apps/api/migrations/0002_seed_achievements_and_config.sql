-- Migration 0002: Seed ANODOS Achievements Catalog (28 badges across all 7 categories) & Default Service Config

INSERT OR IGNORE INTO achievements (code, category, title_en, title_ar, description_en, description_ar, tier, icon_key, threshold, is_repeatable, sort_order) VALUES
-- Consistency
('streak_3', 'consistency', 'First Sparks', 'الشرارة الأولى', 'Maintain a 3-day verified solving streak.', 'حافظ على سلسلة حلول موثقة لمدة 3 أيام متتالية.', 'bronze', 'flame_step', 3, 0, 10),
('streak_7', 'consistency', 'Ionian Cadence', 'الإيقاع الأيوني', 'Maintain a 7-day continuous solving streak.', 'حافظ على استمرارية الحل لمدة 7 أيام متتالية.', 'silver', 'flame_crest', 7, 0, 11),
('streak_30', 'consistency', 'Unbroken Ascent', 'صعود بلا انقطاع', 'Reach a 30-day verified solving streak.', 'حقق سلسلة استمرارية موثقة لمدة 30 يوماً.', 'gold', 'flame_apex', 30, 0, 12),
('active_days_100', 'consistency', 'Centurion Discipline', 'انضباط المائة يوم', 'Log at least one accepted solve on 100 distinct calendar days.', 'سجّل حلاً مقبولاً واحداً على الأقل في 100 يوم مختلف.', 'obsidian', 'calendar_pillar', 100, 0, 13),

-- Solving Milestones
('solved_10', 'solving', 'First Ascent', 'الصعود الأول', 'Solve 10 unique Codeforces problems.', 'احل 10 مسائل فريدة على Codeforces.', 'bronze', 'steps_10', 10, 0, 20),
('solved_50', 'solving', 'Steady Climber', 'متسلق ثابت', 'Solve 50 unique Codeforces problems.', 'احل 50 مسألة فريدة على Codeforces.', 'bronze', 'steps_50', 50, 0, 21),
('solved_150', 'solving', 'Algorithmic Builder', 'بنّاء الخوارزميات', 'Solve 150 unique Codeforces problems.', 'احل 150 مسألة فريدة على Codeforces.', 'silver', 'steps_150', 150, 0, 22),
('solved_500', 'solving', 'Polymath Solver', 'حلّال متمرّس', 'Solve 500 unique Codeforces problems.', 'احل 500 مسألة فريدة على Codeforces.', 'gold', 'steps_500', 500, 0, 23),
('solved_1000', 'solving', 'Mount Olympus', 'قمة أوليمبوس', 'Solve 1,000 unique Codeforces problems.', 'احل 1000 مسألة فريدة على Codeforces.', 'obsidian', 'steps_1000', 1000, 0, 24),

-- Difficulty Milestones
('diff_1200', 'difficulty', 'Pupil Threshold', 'عتبة المتعلم', 'Solve a problem rated 1200 or higher.', 'احل مسألة بتقييم صعوبة 1200 أو أعلى.', 'bronze', 'peak_1200', 1200, 0, 30),
('diff_1600', 'difficulty', 'Expert Horizon', 'أفق الخبير', 'Solve a problem rated 1600 or higher.', 'احل مسألة بتقييم صعوبة 1600 أو أعلى.', 'silver', 'peak_1600', 1600, 0, 31),
('diff_1900', 'difficulty', 'Candidate Summit', 'قمة المرشح', 'Solve a problem rated 1900 or higher.', 'احل مسألة بتقييم صعوبة 1900 أو أعلى.', 'gold', 'peak_1900', 1900, 0, 32),
('diff_2200', 'difficulty', 'Master Citadel', 'قلعة الأستاذ', 'Solve a problem rated 2200 or higher.', 'احل مسألة بتقييم صعوبة 2200 أو أعلى.', 'obsidian', 'peak_2200', 2200, 0, 33),

-- Topic Development
('topic_dp_20', 'topics', 'DP Architect', 'مهندس البرمجة الديناميكية', 'Solve 20 unique Dynamic Programming problems.', 'احل 20 مسألة فريدة في البرمجة الديناميكية.', 'silver', 'grid_dp', 20, 0, 40),
('topic_graphs_20', 'topics', 'Graph Navigator', 'ملاح الرسوم البيانية', 'Solve 20 unique Graph Theory problems.', 'احل 20 مسألة فريدة في نظرية الرسوم البيانية.', 'silver', 'nodes_graph', 20, 0, 41),
('topic_ds_20', 'topics', 'Structure Forger', 'صانع هياكل البيانات', 'Solve 20 unique Data Structures problems.', 'احل 20 مسألة فريدة في هياكل البيانات.', 'silver', 'tree_ds', 20, 0, 42),
('topic_math_20', 'topics', 'Euclidean Mind', 'عقل إقليدي', 'Solve 20 unique Math or Number Theory problems.', 'احل 20 مسألة فريدة في الرياضيات أو نظرية الأعداد.', 'silver', 'compass_math', 20, 0, 43),
('topic_breadth_8', 'topics', 'Versatile Strategist', 'استراتيجي متعدد المجالات', 'Solve at least 5 problems in 8 distinct algorithm topics.', 'احل 5 مسائل على الأقل في 8 موضوعات خوارزمية مختلفة.', 'gold', 'polyhedron_breadth', 8, 0, 44),

-- Contest Progress
('contest_first', 'contests', 'Into The Arena', 'دخول الميدان', 'Complete your first rated Codeforces contest.', 'أكمل أول مسابقة مصنفة لك على Codeforces.', 'bronze', 'laurel_1', 1, 0, 50),
('contest_10', 'contests', 'Seasoned Competitor', 'متسابق متمرس', 'Participate in 10 rated Codeforces contests.', 'شارك في 10 مسابقات مصنفة على Codeforces.', 'silver', 'laurel_10', 10, 0, 51),
('contest_50', 'contests', 'Veteran Strategist', 'محارب قديم', 'Participate in 50 rated Codeforces contests.', 'شارك في 50 مسابقة مصنفة على Codeforces.', 'gold', 'laurel_50', 50, 0, 52),
('upsolve_15', 'contests', 'Relentless Upsolver', 'مثابر ما بعد المسابقة', 'Upsolve 15 problems from contests you competed in.', 'احل 15 مسألة بعد انتهاء المسابقات التي شاركت فيها.', 'silver', 'arrow_upsolve', 15, 0, 53),

-- Personal Records
('rating_gain_100', 'records', 'Breakthrough Surge', 'قفزة نوعية', 'Gain +100 or more rating in a single rated contest.', 'حقق زيادة +100 نقطة تقييم أو أكثر في مسابقة واحدة.', 'gold', 'surge_100', 100, 0, 60),
('daily_record_5', 'records', 'Deep Focus Day', 'يوم تركيز عميق', 'Solve 5 unique problems in a single calendar day.', 'احل 5 مسائل فريدة في يوم واحد.', 'silver', 'zenith_5', 5, 0, 61),
('first_try_25', 'records', 'Clean Precision', 'دقة متناهية', 'Solve 25 unique problems on the very first submission.', 'احل 25 مسألة فريدة من المحاولة الأولى.', 'gold', 'prism_precision', 25, 0, 62),

-- Social Achievements
('social_first_friend', 'social', 'Ally Found', 'رفيق الصعود', 'Connect with your first friend on ANODOS.', 'أضف أول صديق لك على ANODOS.', 'bronze', 'link_ally', 1, 0, 70),
('social_arena_win_1', 'social', 'Arena Victor', 'منتصر الساحة', 'Win your first verified 1v1 Arena challenge.', 'فُز بأول تحدٍ فردي موثق في الساحة.', 'silver', 'shield_victor', 1, 0, 71),
('social_arena_win_10', 'social', 'Arena Champion', 'بطل الساحة', 'Win 10 verified 1v1 Arena challenges.', 'فُز في 10 تحديات فردية موثقة في الساحة.', 'obsidian', 'crown_champion', 10, 0, 72);

INSERT OR IGNORE INTO service_config (key, value_json) VALUES
('cf_sync_profile_ttl_seconds', '300'),
('cf_sync_submissions_ttl_seconds', '180'),
('cf_sync_catalog_ttl_seconds', '21600'),
('arena_max_active_challenges_per_user', '5'),
('arena_late_recalc_window_minutes', '15'),
('maintenance_mode', 'false');
