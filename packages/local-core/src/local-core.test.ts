import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import {
  FIXTURE_CATALOG_PROBLEMS,
  FIXTURE_RATING_HISTORY,
  FIXTURE_USERS,
  buildFixtureSubmissions,
  normalizeProblemCatalog,
  normalizeCfRatingChanges,
  normalizeCfSubmissions,
  normalizeCfUser,
} from '@anodos/codeforces';
import {
  AnodosLocalRepository,
  exportLocalBackup,
  importLegacyCloudExport,
  importLocalBackup,
  sha256HexSync,
  verifyLocalBackupJson,
  wipeAllLocalData,
  type SqlExecutor,
  type SqlParam,
} from './index.js';

export function createTestSqliteExecutor(): { sql: SqlExecutor; close: () => void } {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  let txDepth = 0;

  const sql: SqlExecutor = {
    async exec(statement: string) {
      db.exec(statement);
    },
    async run(statement: string, params: SqlParam[] = []) {
      const info = db.prepare(statement).run(...params);
      return { changes: info.changes };
    },
    async get<T = Record<string, unknown>>(statement: string, params: SqlParam[] = []) {
      const row = db.prepare(statement).get(...params);
      return (row as T | undefined) ?? null;
    },
    async all<T = Record<string, unknown>>(statement: string, params: SqlParam[] = []) {
      return db.prepare(statement).all(...params) as T[];
    },
    async transaction<T>(fn: () => Promise<T>) {
      const sp = `sp_${++txDepth}`;
      db.exec(`SAVEPOINT ${sp}`);
      try {
        const result = await fn();
        db.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
        throw err;
      }
    },
  };

  return { sql, close: () => db.close() };
}

describe('Phase R1 — @anodos/local-core SQLite Repository, Analytics, Training & Verified Backups', () => {
  it('resolves Arabic text for stored achievement notifications and tolerates old malformed metadata', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();
      for (const [id, metadata] of [['older', '{'], ['newer', '{"achievementCode":"streak_3"}']]) {
        await sql.run(
          `INSERT INTO local_notifications (id, handle_lower, type, title, body, data_json, created_at)
           VALUES (?, 'test_user', 'achievement_unlocked', 'First Sparks', 'Stored text', ?, ?)`,
          [id!, metadata!, id === 'newer' ? '2026-11-02T00:00:00Z' : '2026-11-01T00:00:00Z'],
        );
      }
      const { items, unreadCount } = await repo.listLocalNotifications('test_user');
      expect(unreadCount).toBe(2);
      expect(items[0]?.title).toBe('First Sparks');
      expect(items[0]?.achievementAr).toEqual({
        title: 'الشرارة الأولى', body: 'حافظ على سلسلة حلول موثقة لمدة 3 أيام متتالية.',
      });
      expect(items[1]?.achievementAr).toBeUndefined();
    } finally {
      close();
    }
  });

  it('initializes 57 active and 19 archived bilingual achievement definitions, prevents duplicate submissions, updates pending verdicts, and computes timezone-aware local analytics', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      const achCount = await sql.get<{ c: number }>('SELECT COUNT(*) as c FROM achievements');
      expect(achCount?.c).toBe(76);
      expect((await repo.evaluateAndPersistAchievements('alex_cp','UTC')).totalCount).toBe(57);

      const nowSec = Math.floor(Date.UTC(2026, 5, 10, 12, 0, 0) / 1000);
      await repo.upsertAccount('alex_cp', true);
      await repo.saveCfProfile(normalizeCfUser(FIXTURE_USERS.alex_cp!, new Date(nowSec * 1000).toISOString()));
      await repo.replaceRatingHistory('alex_cp', normalizeCfRatingChanges(FIXTURE_RATING_HISTORY.alex_cp!));

      const rawSubs = buildFixtureSubmissions('alex_cp', nowSec);
      const normSubs = normalizeCfSubmissions(rawSubs);
      await repo.upsertSubmissions('alex_cp', normSubs);
      // Upserting the same submissions twice must never duplicate rows
      await repo.upsertSubmissions('alex_cp', normSubs);

      // Pending submission changes verdict from TESTING -> OK on re-upsert
      await repo.upsertSubmissions('alex_cp', [
        {
          cfSubmissionId: 999999001,
          contestId: 2050,
          problemIndex: 'C',
          problemKey: '2050-C',
          problemName: 'Pending Problem',
          problemRating: 1500,
          tags: ['dp'],
          verdict: 'TESTING',
          programmingLanguage: 'C++20',
          creationTimeSeconds: nowSec - 60,
          participantType: 'PRACTICE',
        },
      ]);
      await repo.upsertSubmissions('alex_cp', [
        {
          cfSubmissionId: 999999001,
          contestId: 2050,
          problemIndex: 'C',
          problemKey: '2050-C',
          problemName: 'Pending Problem',
          problemRating: 1500,
          tags: ['dp'],
          verdict: 'OK',
          programmingLanguage: 'C++20',
          creationTimeSeconds: nowSec - 60,
          participantType: 'PRACTICE',
        },
      ]);

      const storedSubs = await repo.getSubmissions('alex_cp');
      expect(storedSubs.length).toBe(normSubs.length + 1);
      expect(storedSubs.find((s) => s.cfSubmissionId === 999999001)?.verdict).toBe('OK');

      const solved = await repo.rebuildSolvedProblems('alex_cp');
      expect(solved.some((s) => s.problemKey === '2050-C')).toBe(true);

      const dashUtc = await repo.getDashboardData('alex_cp', 'UTC', nowSec * 1000);
      const fullUtc = await repo.getFullAnalyticsData('alex_cp', 'UTC', 'ALL', nowSec * 1000);
      const calRiyadh = await repo.getCalendarData('alex_cp', 'Asia/Riyadh', nowSec * 1000);

      expect(dashUtc?.summary.uniqueSolvedCount).toBe(fullUtc?.problems.uniqueSolvedCount);
      expect(dashUtc?.summary.currentStreak).toBe(fullUtc?.calendar.currentStreak);
      expect(calRiyadh?.calendar.timezone).toBe('Asia/Riyadh');
    } finally {
      close();
    }
  });

  it('keeps earned legacy awards in the archive and does not create historical alerts on first evaluation', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();
      await repo.upsertAccount('alex_cp', true);
      await sql.run("INSERT INTO user_achievements VALUES ('alex_cp', 'streak_3', '2025-01-01T12:00:00.000Z', 3, 1)");
      await repo.saveSyncState('alex_cp', { backfillComplete: true, lastSource: 'direct' });
      const first = await repo.evaluateAndPersistAchievements('alex_cp', 'UTC');
      const second = await repo.evaluateAndPersistAchievements('alex_cp', 'Asia/Riyadh');
      expect(first.items.some(row => row.code === 'streak_3')).toBe(false);
      expect(second.archived).toMatchObject([{code:'streak_3', unlockedAt:'2025-01-01T12:00:00.000Z', isFeatured:true}]);
      expect((await repo.listLocalNotifications('alex_cp')).unreadCount).toBe(0);
    } finally { close(); }
  });

  it('runs local goals, weekly plans, solve reconciliation, offline practice timer, and idempotent achievements without backend', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      const nowMs = Date.UTC(2026, 5, 10, 12, 0, 0);
      const nowSec = Math.floor(nowMs / 1000);
      await repo.upsertAccount('alex_cp', true);
      await repo.saveCfProfile(normalizeCfUser(FIXTURE_USERS.alex_cp!, new Date(nowMs).toISOString()));
      await repo.replaceRatingHistory('alex_cp', normalizeCfRatingChanges(FIXTURE_RATING_HISTORY.alex_cp!));
      await repo.upsertSubmissions('alex_cp', normalizeCfSubmissions(buildFixtureSubmissions('alex_cp', nowSec)));
      await repo.rebuildSolvedProblems('alex_cp');

      const catalog = normalizeProblemCatalog(FIXTURE_CATALOG_PROBLEMS, []);
      const count = await repo.upsertProblemCatalog(catalog);
      expect(count).toBe(catalog.length);

      const dpQuery = await repo.queryCatalog({ tag: 'dp', minRating: 900, maxRating: 2000 });
      expect(dpQuery.total).toBeGreaterThan(0);

      await repo.saveGoal('alex_cp', {
        targetRating: 1900,
        dailyMinutes: 60,
        trainingDays: [1, 2, 3, 4, 5],
        weakTopics: ['dp', 'graphs'],
        preferredMinRating: 1300,
        preferredMaxRating: 1800,
        contestPrepGoal: 'Div2 C/D consistency',
        weeklySolveTarget: 8,
      });

      const plan = await repo.generateAndSaveWeeklyPlan('alex_cp', 'UTC', nowMs);
      expect(plan.items.length).toBeGreaterThan(0);
      const firstKey = plan.items[0]!.problemKey;

      // Simulate user solving the first plan problem on Codeforces
      const [cid, idx] = firstKey.split('-');
      await repo.upsertSubmissions('alex_cp', [
        {
          cfSubmissionId: 88888888,
          contestId: Number(cid),
          problemIndex: idx ?? 'A',
          problemKey: firstKey,
          problemName: plan.items[0]!.problemName,
          problemRating: plan.items[0]!.problemRating,
          tags: plan.items[0]!.tags,
          verdict: 'OK',
          programmingLanguage: 'C++20',
          creationTimeSeconds: nowSec + 10,
          participantType: 'PRACTICE',
        },
      ]);
      await repo.rebuildSolvedProblems('alex_cp');

      const reconciled = await repo.reconcileWeeklyPlan('alex_cp');
      expect(reconciled.newlyVerified).toContain(firstKey);
      expect(reconciled.plan?.completedItems).toBeGreaterThanOrEqual(1);

      // Practice session offline lifecycle
      const session = await repo.startPracticeSession(
        'alex_cp',
        { title: 'Offline DP Sprint', targetDurationSec: 1800, problemKeys: [firstKey] },
        nowMs,
      );
      const paused = await repo.updatePracticeSession(session.id, 'pause', { nowMs: nowMs + 60_000 });
      expect(paused?.status).toBe('paused');
      const noted = await repo.updatePracticeSession(session.id, 'notes', { notes: 'Key DP state observation' });
      expect(noted?.notes).toBe('Key DP state observation');
      const ended = await repo.updatePracticeSession(session.id, 'end', { nowMs: nowMs + 120_000 });
      expect(ended?.status).toBe('completed');
      expect(ended?.solvedKeys).toContain(firstKey);

      const before = (await repo.listMlFeedbackEvents('alex_cp')).length;
      const short = await repo.startPracticeSession('alex_cp',{targetDurationSec:2,problemKeys:[firstKey]},nowMs);
      await Promise.all((['end','end','pause'] as const).map(action=>repo.updatePracticeSession(short.id,action,{nowMs:nowMs+3000, notes:'تم'})));
      expect(await repo.getPracticeSession(short.id)).toMatchObject({status:'completed',notes:'تم',endedAtMs:nowMs+2000});
      expect((await repo.listMlFeedbackEvents('alex_cp')).length).toBe(before+1);

      // Achievements evaluated & unlocked idempotently without duplicate notifications
      const ach1 = await repo.evaluateAndPersistAchievements('alex_cp', 'UTC', {}, nowMs);
      expect(ach1.unlockedCount).toBeGreaterThan(0);
      const ach2 = await repo.evaluateAndPersistAchievements('alex_cp', 'UTC', {}, nowMs + 5000);
      expect(ach2.newlyUnlocked.length).toBe(0);

      const firstUnlocked = ach1.items.find((i) => i.unlocked)!;
      const featured = await repo.toggleFeaturedAchievement('alex_cp', firstUnlocked.code);
      expect(featured).toBe(true);
    } finally {
      close();
    }
  });

  it('exports checksummed backups, rejects tampered or malformed imports, restores cleanly, imports legacy cloud export, and wipes local data', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();
      await repo.upsertAccount('alex_cp', true);
      await repo.saveGoal('alex_cp', {
        targetRating: 2000,
        dailyMinutes: 90,
        trainingDays: [1, 3, 5],
        weakTopics: ['graphs'],
        preferredMinRating: 1500,
        preferredMaxRating: 1900,
        contestPrepGoal: 'CM push',
        weeklySolveTarget: 12,
      });
      await repo.saveProblemBookmark('alex_cp', {
        problemKey: '1955-E',
        problemName: 'Long Inversions',
        problemRating: 1700,
        tags: ['greedy', 'data structures'],
        notes: 'Use difference array',
      });
      await repo.recordMlFeedbackEvent({
        handle: 'alex_cp',
        problemKey: '1955-E',
        problemRating: 1700,
        tags: ['greedy'],
        eventType: 'bookmarked',
      });

      const exported = await exportLocalBackup(repo);
      const rawJson = JSON.stringify(exported);
      expect(sha256HexSync('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
      expect(verifyLocalBackupJson(rawJson).schemaVersion).toBe(2);

      // Tampering with payload must be rejected by checksum check
      const tampered = JSON.parse(rawJson) as typeof exported;
      tampered.data.trainingGoals[0]!.targetRating = 3500;
      expect(() => verifyLocalBackupJson(JSON.stringify(tampered))).toThrow(/checksum/i);

      // Full wipe clears everything
      await wipeAllLocalData(repo);
      expect((await repo.getPreferences()).activeHandle).toBeNull();
      expect(await repo.getGoal('alex_cp')).toBeNull();
      expect((await repo.listSavedProblems('alex_cp')).length).toBe(0);

      // Restore from verified backup brings back all personal & ML state
      const restored = await importLocalBackup(repo, rawJson, 'replace');
      expect(restored.importedGoals).toBe(1);
      expect(restored.importedSaved).toBe(1);
      expect(restored.importedMlEvents).toBe(1);
      expect((await repo.getGoal('alex_cp'))?.targetRating).toBe(2000);
      expect((await repo.listSavedProblems('alex_cp'))[0]?.notes).toBe('Use difference array');

      // Legacy Cloud Export one-time pull works cleanly
      const legacy = await importLegacyCloudExport(repo, 'maya_dev', {
        trainingGoals: [
          {
            target_rating: 1700,
            daily_minutes: 45,
            training_days_json: '[1,2,4]',
            weak_topics_json: '["dp"]',
            preferred_min_rating: 1200,
            preferred_max_rating: 1600,
            contest_prep_goal: '',
            weekly_solve_target: 7,
          },
        ],
        savedProblems: [
          { problem_key: '1900-C', problem_name: 'Anji Binary Tree', problem_rating: 1300, tags_json: '["trees"]', notes: 'DFS' },
        ],
        trainingSessions: [],
      });
      expect(legacy.importedGoals).toBe(1);
      expect(legacy.importedSaved).toBe(1);
    } finally {
      close();
    }
  });

  it('verifies 100% compatibility importing a v2.0.1 JSON backup into v3.0 Schema v2 and invalidates stale analytics cache', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      // Seed a stale v3.0 analytics cache entry to verify importLocalBackup invalidates it
      await repo.sql.run(
        `INSERT INTO local_analytics_cache (handle_lower, cache_key, data_fingerprint, payload_json, computed_at)
         VALUES ('stale_user', 'dashboard', 'fp1', '{"stale":true}', '2026-11-20T00:00:00.000Z')`,
      );

      // Construct an exact v2.0.1 (commit a9c89d9) schemaVersion 2 JSON envelope with SHA-256 checksum
      const v201Data = {
        accounts: [
          {
            handleLower: 'v2_tester',
            handle: 'v2_tester',
            isPrimary: true,
            addedAt: '2026-10-01T10:00:00.000Z',
            lastOpenedAt: '2026-11-21T18:00:00.000Z',
          },
        ],
        preferences: {
          activeHandle: 'v2_tester',
          theme: 'dark' as const,
          locale: 'ar' as const,
          timezone: 'Asia/Riyadh',
          syncIntervalMinutes: 30,
          relayFallbackEnabled: true,
          quietHoursStart: '23:00',
          quietHoursEnd: '07:00',
          notifyDailyReminder: true,
          notifyAchievements: true,
          mlEnabled: true,
        },
        trainingGoals: [
          {
            handleLower: 'v2_tester',
            targetRating: 1900,
            dailyMinutes: 75,
            trainingDays: [0, 1, 2, 4, 6],
            weakTopics: ['dp', 'graphs'],
            preferredMinRating: 1400,
            preferredMaxRating: 1800,
            contestPrepGoal: 'Div. 2 Expert',
            weeklySolveTarget: 10,
            updatedAt: '2026-11-20T12:00:00.000Z',
          },
        ],
        trainingPlans: [
          {
            id: 'plan-v201-1',
            handleLower: 'v2_tester',
            weekStartDate: '2026-11-16',
            weekEndDate: '2026-11-22',
            status: 'active',
            summaryNote: 'DP and graphs focus',
            createdAt: '2026-11-16T08:00:00.000Z',
            updatedAt: '2026-11-20T08:00:00.000Z',
            items: [
              {
                id: 'item-v201-1',
                dayIndex: 0,
                scheduledDate: '2026-11-16',
                problemKey: '1980-D',
                problemName: 'GCD-sequence',
                problemRating: 1400,
                tags: ['math', 'greedy'],
                itemType: 'topic_drill',
                reason: 'Target weak area',
                status: 'completed',
                completedAt: '2026-11-17T10:00:00.000Z',
              },
            ],
          },
        ],
        trainingSessions: [
          {
            id: 'sess-v201-1',
            handleLower: 'v2_tester',
            planId: 'plan-v201-1',
            title: 'v2.0.1 Practice Sprint',
            status: 'completed',
            startedAtMs: 1732000000000,
            targetDurationSec: 1800,
            pausedAtMs: null,
            totalPausedMs: 0,
            endedAtMs: 1732001500000,
            problemQueueKeys: ['1980-D'],
            solvedKeys: ['1980-D'],
            notes: 'Prefix/suffix GCD trick',
            updatedAt: '2026-11-19T10:00:00.000Z',
          },
        ],
        savedProblems: [
          {
            handleLower: 'v2_tester',
            problemKey: '1980-E',
            problemName: 'Permutation of Rows and Columns',
            problemRating: 1600,
            tags: ['constructive algorithms'],
            notes: 'Revisit row/col invariants',
            savedAt: '2026-11-19T12:00:00.000Z',
          },
        ],
        userAchievements: [
          {
            handleLower: 'v2_tester',
            achievementCode: 'solved_10',
            unlockedAt: '2026-10-02T12:00:00.000Z',
            progressValue: 10,
            isFeatured: true,
          },
        ],
        mlTopicMastery: [
          {
            handleLower: 'v2_tester',
            tag: 'dp',
            masteryRating: 1525.5,
            uncertainty: 112.0,
            halfLifeDays: 14,
            attemptsCount: 18,
            solvedCount: 11,
            lastEventSec: 1732000000,
            updatedAt: '2026-11-20T12:00:00.000Z',
          },
        ],
        mlFeedbackEvents: [
          {
            id: 'mlfb-v201-1',
            handleLower: 'v2_tester',
            problemKey: '1980-E',
            problemRating: 1600,
            tags: ['constructive algorithms'],
            eventType: 'too_hard',
            featureVector: [0.2, 0.1, 0.5, 0.0, 0.4, 0.1, 0.3, 0.2, 0.1, 0.0, 0.5, 0.6],
            outcomeLabel: 0,
            createdAtSec: 1732000100,
          },
        ],
        mlModelState: [
          {
            handleLower: 'v2_tester',
            stage: 'ML-2' as const,
            weights: [0.1, -0.2, 0.3, 0.05, 0.15, -0.1, 0.2, 0.0, 0.05, 0.1, -0.05, 0.25],
            bias: -0.08,
            alpha: 0.7,
            samplesTrained: 64,
            positiveSamples: 38,
            negativeSamples: 26,
            baselineLogLoss: 0.64,
            mlLogLoss: 0.51,
            baselineNdcg: 0.72,
            mlNdcg: 0.84,
            updatedAt: '2026-11-20T12:00:00.000Z',
          },
        ],
      };

      const v201BackupJson = JSON.stringify({
        app: 'ANODOS',
        schemaVersion: 2,
        exportedAt: '2026-11-21T20:06:00.000Z',
        checksumSha256: sha256HexSync(JSON.stringify(v201Data)),
        data: v201Data,
      });

      const summary = await importLocalBackup(repo, v201BackupJson, 'replace');
      expect(summary).toEqual({
        importedGoals: 1,
        importedPlans: 1,
        importedSessions: 1,
        importedSaved: 1,
        importedMlEvents: 1,
      });

      const prefs = await repo.getPreferences();
      expect(prefs.activeHandle).toBe('v2_tester');
      expect(prefs.locale).toBe('ar');
      expect(prefs.timezone).toBe('Asia/Riyadh');

      const goal = await repo.getGoal('v2_tester');
      expect(goal?.targetRating).toBe(1900);
      expect(goal?.weakTopics).toEqual(['dp', 'graphs']);

      const mlState = await repo.getMlModelState('v2_tester');
      expect(mlState?.stage).toBe('ML-2');
      expect(mlState?.samplesTrained).toBe(64);
      expect(mlState?.alpha).toBeCloseTo(0.7, 5);

      const masteries = await repo.getMlTopicMasteries('v2_tester');
      expect(masteries[0]?.tag).toBe('dp');
      expect(masteries[0]?.masteryRating).toBeCloseTo(1525.5, 5);

      // Confirm stale v3.0 materialized analytics cache was invalidated on import
      const cacheCount = await repo.sql.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM local_analytics_cache');
      expect(cacheCount?.cnt).toBe(0);
    } finally {
      close();
    }
  });
});

describe('3.3 migration and practice history',()=>{
  it('preserves existing data, joins by CF id and replays late verdicts once',async()=>{
    const {sql,close}=createTestSqliteExecutor();
    try{
      let repo=new AnodosLocalRepository(sql);
      await repo.init();
      const profile=normalizeCfUser(FIXTURE_USERS.alex_cp!,new Date().toISOString());
      await repo.saveCfProfile({...profile,rating:1217});
      await repo.upsertAccount('alex_cp');
      await sql.exec('DROP TABLE coach_picks; DELETE FROM local_schema_migrations WHERE version=5');
      repo=new AnodosLocalRepository(sql);
      await repo.init();
      expect((await repo.getCfProfile('alex_cp'))?.rating).toBe(1217);
      expect((await repo.getLocalCoachInsight('alex_cp','Asia/Damascus')).summary).not.toContain('pts to target');
      expect(await repo.getGoal('alex_cp')).toBeNull();
      await repo.saveGoal('alex_cp',{targetRating:1600,preferredMinRating:1100,preferredMaxRating:1500,
        dailyMinutes:30,trainingDays:[1],weakTopics:[],weeklySolveTarget:5});
      expect((await repo.getLocalCoachInsight('alex_cp','Asia/Damascus')).summary).toContain('383 pts to target');
      const row=normalizeCfSubmissions(buildFixtureSubmissions('alex_cp',200000))[0]!;
      const pick={problemKey:row.problemKey,rating:1300,mlStage:'ML-1',featureVector:[1,2],tags:['dp']};
      await repo.rememberPick('alex_cp',pick,100);
      await repo.rememberPick('alex_cp',pick,101);
      const first=(await repo.picks('alex_cp'))[0]!;
      expect(first.rating).toBe(1217);
      expect(await repo.picks('alex_cp')).toHaveLength(1);
      expect(await repo.picks('another')).toHaveLength(0);
      const submit=(id:number,time:number,verdict:string,key=row.problemKey)=>repo.upsertSubmissions('alex_cp',
        [{...row,cfSubmissionId:id,creationTimeSeconds:time,verdict,problemKey:key}]);
      await submit(1,90,'WRONG_ANSWER');
      await submit(2,105,'OK','9876-A');
      await submit(3,110,'TESTING');
      expect((await repo.picks('alex_cp'))[0]?.outcome).toBe('attempted');
      await submit(3,110,'WRONG_ANSWER');
      expect((await repo.picks('alex_cp'))[0]?.outcome).toBe('unsolved');
      await repo.respondToPick('alex_cp',first.id,'hard');
      await submit(4,115,'OK');
      await submit(4,115,'OK');
      const final=(await repo.picks('alex_cp'))[0]!;
      expect(final).toMatchObject({outcome:'solved',feedback:'hard'});
      expect(JSON.parse(final.attempts).map((a:{id:number})=>a.id)).toEqual([3,4]);
      await repo.respondToPick('alex_cp',first.id,'dismissed');
      await repo.rememberPick('alex_cp',{...pick,problemKey:'123-B'},130);
      await repo.respondToPick('alex_cp',(await repo.picks('alex_cp'))[0]!.id,'skip');
      expect(await repo.listMlFeedbackEvents('alex_cp')).toEqual([]);
      const backup=await exportLocalBackup(repo);
      const old={...backup.data}; delete old.picks;
      expect(verifyLocalBackupJson(JSON.stringify({...backup,data:old,checksumSha256:sha256HexSync(JSON.stringify(old))})).data.picks).toBeUndefined();
      await repo.resetMlState('alex_cp');
      expect(await repo.picks('alex_cp')).toHaveLength(0);
      await importLocalBackup(repo,JSON.stringify(backup),'replace');
      expect((await repo.picks('alex_cp')).map(p=>p.feedback)).toEqual([null,'dismissed']);
      expect(await sql.get('PRAGMA integrity_check')).toEqual({integrity_check:'ok'});
      await wipeAllLocalData(repo);
      expect(await repo.picks('alex_cp')).toEqual([]);
    } finally {close()}
  });
});
