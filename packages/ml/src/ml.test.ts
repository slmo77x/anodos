import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { CatalogProblem, CfSubmissionRecord, SolvedProblemRecord } from '@anodos/shared';
import {
  AnodosLocalRepository,
  type MlFeedbackEventRecord,
  type SqlExecutor,
  type SqlParam,
} from '@anodos/local-core';
import {
  assessDataMaturity,
  buildCausalTrainingStream,
  computeChronologicalMastery,
  evaluateTemporalHoldout,
  extractCandidateFeatures,
  recordFeedbackAndUpdateLocalMl,
  recommendWithLocalRepo,
  trainAndRecommendOnDevice,
  type TemporalBacktestResult,
} from './index.js';

function createTestSqliteExecutor(): { sql: SqlExecutor; close: () => void } {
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
      return (db.prepare(statement).get(...params) as T | undefined) ?? null;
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

const ALL_TAGS = ['dp', 'graphs', 'greedy', 'binary search', 'math', 'data structures', 'trees', 'strings'];

function buildRealisticCatalog(size = 180): CatalogProblem[] {
  const catalog: CatalogProblem[] = [];
  for (let i = 0; i < size; i++) {
    const contestId = 1500 + Math.floor(i / 4) * 10;
    const idx = ['A', 'B', 'C', 'D'][i % 4]!;
    const rating = 800 + (i % 15) * 100; // 800..2200
    const tag1 = ALL_TAGS[i % ALL_TAGS.length]!;
    const tag2 = ALL_TAGS[(i + 3) % ALL_TAGS.length]!;
    catalog.push({
      problemKey: `${contestId}-${idx}`,
      contestId,
      problemIndex: idx,
      name: `Benchmark Problem ${contestId}${idx}`,
      rating,
      tags: tag1 === tag2 ? [tag1] : [tag1, tag2],
      solvedCount: 500 + ((i * 733) % 12000),
    });
  }
  return catalog;
}

interface PersonaSpec {
  name: string;
  userRating: number;
  strongTags: string[];
  weakTags: string[];
  numEvents: number;
  breakDaysBeforeEnd?: number;
  waMultiplier?: number;
}

/**
 * Generates a realistic, strictly chronological persona timeline where true solve probability
 * depends on true latent per-topic skill + difficulty delta (unknown to the recommender!).
 */
function simulatePersona(spec: PersonaSpec, catalog: CatalogProblem[]): {
  submissions: CfSubmissionRecord[];
  solved: SolvedProblemRecord[];
  feedback: MlFeedbackEventRecord[];
} {
  const submissions: CfSubmissionRecord[] = [];
  const solved: SolvedProblemRecord[] = [];
  const feedback: MlFeedbackEventRecord[] = [];
  const solvedSet = new Set<string>();

  const startSec = 1_700_000_000;
  let subId = 500_000;

  // True latent per-tag skill
  const trueSkill = new Map<string, number>();
  for (const tag of ALL_TAGS) {
    if (spec.strongTags.includes(tag)) trueSkill.set(tag, spec.userRating + 220);
    else if (spec.weakTags.includes(tag)) trueSkill.set(tag, spec.userRating - 260);
    else trueSkill.set(tag, spec.userRating);
  }

  // Filter catalog near user's band so problems are plausible attempts
  const candidates = catalog.filter(
    (p) => p.rating !== null && p.rating >= Math.max(800, spec.userRating - 400) && p.rating <= spec.userRating + 400,
  );

  for (let step = 0; step < spec.numEvents; step++) {
    const p = candidates[step % candidates.length]!;
    if (solvedSet.has(p.problemKey)) continue;

    // Optional break gap near 70% mark for "Returning After Break" persona
    const breakOffset =
      spec.breakDaysBeforeEnd && step >= Math.floor(spec.numEvents * 0.7)
        ? spec.breakDaysBeforeEnd * 86_400
        : 0;
    const ts = startSec + step * 86_400 + breakOffset;

    const avgSkill =
      p.tags.reduce((acc, t) => acc + (trueSkill.get(t) ?? spec.userRating), 0) / Math.max(1, p.tags.length);
    const diff = (p.rating ?? spec.userRating) - avgSkill;

    // Deterministic pseudo-random threshold for reproducible benchmarks
    const hash = Math.sin((step + 1) * 12.9898 + (p.contestId % 97)) * 43758.5453;
    const u = hash - Math.floor(hash);
    const trueSolveProb = 1 / (1 + Math.exp(diff / 150));

    if (u < trueSolveProb) {
      // Productive solve (optionally 1 WA before AC)
      const waCount = diff > 60 ? (spec.waMultiplier ?? 1) : 0;
      for (let w = 0; w < waCount; w++) {
        submissions.push({
          cfSubmissionId: ++subId,
          contestId: p.contestId,
          problemIndex: p.problemIndex,
          problemKey: p.problemKey,
          problemName: p.name,
          problemRating: p.rating,
          tags: p.tags,
          verdict: 'WRONG_ANSWER',
          programmingLanguage: 'GNU C++20',
          creationTimeSeconds: ts - 600 + w * 120,
          participantType: 'PRACTICE',
        });
      }
      const acSubId = ++subId;
      submissions.push({
        cfSubmissionId: acSubId,
        contestId: p.contestId,
        problemIndex: p.problemIndex,
        problemKey: p.problemKey,
        problemName: p.name,
        problemRating: p.rating,
        tags: p.tags,
        verdict: 'OK',
        programmingLanguage: 'GNU C++20',
        creationTimeSeconds: ts,
        participantType: 'PRACTICE',
      });
      solvedSet.add(p.problemKey);
      solved.push({
        problemKey: p.problemKey,
        contestId: p.contestId,
        problemIndex: p.problemIndex,
        problemName: p.name,
        problemRating: p.rating,
        tags: p.tags,
        firstAcceptedAt: ts,
        firstSubmissionId: acSubId,
        attemptsBeforeAc: waCount,
        totalAttempts: waCount + 1,
        isUpsolve: true,
      });
    } else {
      // Failed / abandoned attempt (2-3 WAs, no AC)
      const tries = 2 + (spec.waMultiplier ?? 0);
      for (let w = 0; w < tries; w++) {
        submissions.push({
          cfSubmissionId: ++subId,
          contestId: p.contestId,
          problemIndex: p.problemIndex,
          problemKey: p.problemKey,
          problemName: p.name,
          problemRating: p.rating,
          tags: p.tags,
          verdict: w % 2 === 0 ? 'WRONG_ANSWER' : 'TIME_LIMIT_EXCEEDED',
          programmingLanguage: 'GNU C++20',
          creationTimeSeconds: ts + w * 180,
          participantType: 'PRACTICE',
        });
      }
      if (step % 5 === 0) {
        feedback.push({
          id: `fb-${step}`,
          handleLower: spec.name,
          problemKey: p.problemKey,
          problemRating: p.rating,
          tags: p.tags,
          eventType: 'too_hard',
          featureVector: [],
          outcomeLabel: 0,
          createdAtSec: ts + 900,
        });
      }
    }
  }

  return { submissions, solved, feedback };
}

describe('Phase R4 — @anodos/ml On-Device Recommendation Engine', () => {
  const catalog = buildRealisticCatalog(180);

  it('enforces multi-criteria cold-start safety (ML-0 on sparse or single-tag profiles) and supports configurable thresholds', () => {
    // 1. Sparse profile (5 solves -> must stay ML-0)
    const sparse = assessDataMaturity({
      uniqueSolves: 5,
      ratedSolves: 4,
      tagCounts: new Map([['greedy', 3], ['math', 2]]),
      labeledOutcomes: 5,
      positiveOutcomes: 4,
      negativeOutcomes: 1,
    });
    expect(sparse.eligibleStage).toBe('ML-0');
    expect(sparse.blockingReasonsEn.length).toBeGreaterThan(0);
    expect(sparse.blockingReasonsAr.length).toBeGreaterThan(0);

    // 2. Single-tag spam (40 solves all in 'implementation' -> low entropy -> MUST stay ML-0!)
    const singleTag = assessDataMaturity({
      uniqueSolves: 40,
      ratedSolves: 40,
      tagCounts: new Map([['implementation', 40]]),
      labeledOutcomes: 40,
      positiveOutcomes: 30,
      negativeOutcomes: 10,
    });
    expect(singleTag.distinctTags).toBe(1);
    expect(singleTag.tagEntropy).toBe(0);
    expect(singleTag.eligibleStage).toBe('ML-0');

    // 3. Configurable threshold override allows promoting earlier in controlled tests
    const relaxed = assessDataMaturity({
      uniqueSolves: 14,
      ratedSolves: 12,
      tagCounts: new Map([
        ['dp', 4],
        ['graphs', 4],
        ['greedy', 3],
        ['math', 3],
      ]),
      labeledOutcomes: 14,
      positiveOutcomes: 9,
      negativeOutcomes: 5,
      thresholds: {
        ml2MinUniqueSolves: 12,
        ml2MinRatedSolves: 10,
        ml2MinDistinctTags: 4,
        ml2MinTagEntropy: 1.0,
        ml2MinLabeledOutcomes: 10,
        ml2MinPositiveOutcomes: 5,
        ml2MinNegativeOutcomes: 3,
      },
    });
    expect(relaxed.eligibleStage).toBe('ML-2');
  });

  it('guarantees strictly zero future leakage in mastery & feature extraction', () => {
    const persona = simulatePersona(
      {
        name: 'leakage_check',
        userRating: 1500,
        strongTags: ['greedy', 'math'],
        weakTags: ['dp', 'graphs'],
        numEvents: 60,
      },
      catalog,
    );

    const cutoffSec = 1_700_000_000 + 30 * 86_400;

    // Run on FULL timeline with cutoffSec
    const masteryFull = computeChronologicalMastery({
      submissions: persona.submissions,
      feedbackEvents: persona.feedback,
      priorRating: 1500,
      cutoffSec,
    });
    const streamFull = buildCausalTrainingStream({
      userRating: 1500,
      submissions: persona.submissions,
      feedbackEvents: persona.feedback,
      cutoffSec,
    });

    // Run on TRUNCATED timeline where ALL future events >= cutoffSec are physically deleted
    const truncatedSubs = persona.submissions.filter((s) => s.creationTimeSeconds < cutoffSec);
    const truncatedFb = persona.feedback.filter((f) => f.createdAtSec < cutoffSec);

    const masteryTrunc = computeChronologicalMastery({
      submissions: truncatedSubs,
      feedbackEvents: truncatedFb,
      priorRating: 1500,
      cutoffSec,
    });
    const streamTrunc = buildCausalTrainingStream({
      userRating: 1500,
      submissions: truncatedSubs,
      feedbackEvents: truncatedFb,
      cutoffSec,
    });

    // Mastery ratings, half-lives, and causal feature vectors must be BIT-IDENTICAL
    expect([...masteryFull.entries()]).toEqual([...masteryTrunc.entries()]);
    expect(streamFull.examples).toEqual(streamTrunc.examples);

    // Candidate feature vector extracted at cutoffSec must also be bit-identical
    const probeProblem = catalog[50]!;
    streamFull.finalContext.nowSec = cutoffSec;
    streamTrunc.finalContext.nowSec = cutoffSec;
    const fvFull = extractCandidateFeatures(probeProblem, streamFull.finalContext);
    const fvTrunc = extractCandidateFeatures(probeProblem, streamTrunc.finalContext);
    expect(fvFull).toEqual(fvTrunc);
  });

  it('reranks cached picks after editing difficulty feedback in SQLite', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();
      await repo.saveCfProfile({
        handle: 'alex_ml',
        handleLower: 'alex_ml',
        rating: 1200,
        maxRating: 1510,
        rank: 'specialist',
        maxRank: 'specialist',
        avatar: null,
        titlePhoto: null,
        contribution: 5,
        friendOfCount: 10,
        organization: null,
        country: null,
        city: null,
        lastOnlineTimeSeconds: 1_710_000_000,
        registrationTimeSeconds: 1_650_000_000,
        lastSyncedAt: new Date().toISOString(),
        syncStatus: 'fresh',
      });
      const now = Math.floor(Date.now()/1000);
      const tags = ['dp'];
      await repo.upsertProblemCatalog([1000,1100,1200,1300,1400,1500].map((rating,i) => ({
        ...catalog[i]!, rating, tags, solvedCount: 500,
      })));
      for (let i=0; i<6; i++) {
        const contestId = 3000+i;
        const problemKey = contestId+'-A';
        await repo.rememberPick('alex_ml', {problemKey, rating:1200, tags, featureVector:[], mlStage:'ML-0'},now-600);
        await repo.upsertSubmissions('alex_ml',[{
          cfSubmissionId: contestId, contestId, problemIndex:'A', problemKey, problemName:'Test',
          problemRating:1200, tags, verdict:'OK', programmingLanguage:'C++', creationTimeSeconds:now-500+i,
          participantType:'PRACTICE',
        }]);
      }
      await repo.rebuildSolvedProblems('alex_ml');
      const answer = async (value:'easy'|'hard') => {
        for (const pick of await repo.picks('alex_ml')) await repo.respondToPick('alex_ml',pick.id,value);
        return (await recommendWithLocalRepo(repo,'alex_ml',{limit:5})).recommendations[0]!;
      };
      const before = (await recommendWithLocalRepo(repo,'alex_ml',{limit:5})).recommendations[0]!;
      const easy = await answer('easy');
      const hard = await answer('hard');
      expect(easy.evidence?.feedbackShift).toBe(120);
      expect(hard.evidence?.feedbackShift).toBe(-120);
      console.log('Top rating before/easy/hard', before.rating,easy.rating,hard.rating);
      expect(before.evidence.feedbackShift).toBe(0);
      expect(easy.rating!).toBeGreaterThan(hard.rating!);
      expect(hard.rating!).toBeLessThanOrEqual(before.rating!);
      expect(easy.rating!).toBeGreaterThanOrEqual(before.rating!);
      expect(await repo.picks('alex_ml')).toHaveLength(6);
    } finally { close(); }
  });

  it('adapts recommendations immediately after local explicit feedback and supports full SQLite persistence + reset', async () => {
    const { sql, close } = createTestSqliteExecutor();
    try {
      const repo = new AnodosLocalRepository(sql);
      await repo.init();

      const persona = simulatePersona(
        {
          name: 'alex_ml',
          userRating: 1450,
          strongTags: ['greedy', 'strings'],
          weakTags: ['dp', 'trees'],
          numEvents: 65,
        },
        catalog,
      );

      await repo.saveCfProfile({
        handle: 'alex_ml',
        handleLower: 'alex_ml',
        rating: 1450,
        maxRating: 1510,
        rank: 'specialist',
        maxRank: 'specialist',
        avatar: null,
        titlePhoto: null,
        contribution: 5,
        friendOfCount: 10,
        organization: null,
        country: null,
        city: null,
        lastOnlineTimeSeconds: 1_710_000_000,
        registrationTimeSeconds: 1_650_000_000,
        lastSyncedAt: new Date().toISOString(),
        syncStatus: 'fresh',
      });
      await repo.upsertSubmissions('alex_ml', persona.submissions);
      await repo.rebuildSolvedProblems('alex_ml');
      await repo.upsertProblemCatalog(catalog);

    // Run on-device ML recommendation via local SQLite repo
    const initial = await recommendWithLocalRepo(repo, 'alex_ml', { limit: 12 });
    expect(['ML-1', 'ML-2']).toContain(initial.stage);
    expect(initial.recommendations.length).toBeGreaterThan(0);

    const adapted=initial.recommendations.find(r=>r.evidence.adaptation);
    expect(adapted?.evidence.adaptation?.n).toBeGreaterThan(4);
    await repo.upsertSubmissions('alex_ml',persona.submissions);
    const reopened = new AnodosLocalRepository(sql);
    const after = await recommendWithLocalRepo(reopened,'alex_ml',{limit:12,forceRecompute:true});
    const signature=(r:typeof initial)=>r.recommendations.map(x=>[x.problemKey,x.predictedSolveProb,x.evidence.adaptation]);
    expect(signature(after)).toEqual(signature(initial));
    expect(await reopened.getMlModelState('second_account')).toBeNull();
    expect(await reopened.getSubmissions('second_account',2000)).toHaveLength(0);

    // Strict unsolved invariant: zero already-solved problems in recommendations
    const solvedSet = new Set(persona.solved.map((s) => s.problemKey));
    for (const rec of initial.recommendations) {
      expect(solvedSet.has(rec.problemKey)).toBe(false);
      expect(rec.reasonEn.length).toBeGreaterThan(8);
      expect(rec.reasonAr.length).toBeGreaterThan(8);
      expect([rec.reasonEn, rec.reasonAr].join(' ')).not.toMatch(/ML-[012]|\bElo\b|solve fit/);
      expect(rec.confidence).toBeGreaterThan(0);
      expect(rec.confidence).toBeLessThanOrEqual(1);
    }

    // Record immediate local feedback ('too_hard') on the top pick
    const topPick = initial.recommendations[0]!;
    const beforeMastery = await repo.getMlTopicMasteries('alex_ml');
    const feedbackRes = await recordFeedbackAndUpdateLocalMl(repo, {
      handle: 'alex_ml',
      problemKey: topPick.problemKey,
      problemRating: topPick.rating,
      tags: topPick.tags,
      eventType: 'too_hard',
      featureVector: topPick.featureVector,
    });

    expect(feedbackRes.updateLatencyMs).toBeGreaterThanOrEqual(0);
    const afterMastery = await repo.getMlTopicMasteries('alex_ml');
    const tag0 = topPick.tags[0]!.toLowerCase();
    const mBefore = beforeMastery.find((m) => m.tag === tag0);
    const mAfter = afterMastery.find((m) => m.tag === tag0);
    if (mBefore && mAfter) {
      expect(mAfter.masteryRating).toBeLessThanOrEqual(mBefore.masteryRating);
    }

    // Model state persisted locally
    const persisted = await repo.getMlModelState('alex_ml');
    expect(persisted).not.toBeNull();
    expect(persisted!.weights.length).toBe(12);

    // Reset ML state cleanly wipes all ML tables without touching CF submissions
    await repo.resetMlState('alex_ml');
    expect(await repo.getMlModelState('alex_ml')).toBeNull();
    expect((await repo.getMlTopicMasteries('alex_ml')).length).toBe(0);
    expect((await repo.listMlFeedbackEvents('alex_ml')).length).toBe(0);
    expect((await repo.getSolvedProblems('alex_ml')).length).toBe(persona.solved.length);

    // Turning mlEnabled=false forces clean ML-0 fallback
    await repo.updatePreferences({ mlEnabled: false });
    const disabledOut = await recommendWithLocalRepo(repo, 'alex_ml', { limit: 10 });
    expect(disabledOut.stage).toBe('ML-0');
    expect(disabledOut.alpha).toBe(0);
    } finally {
      close();
    }
  });

  it('benchmarks Baseline Heuristic vs On-Device ML across 5 realistic chronological personas with zero duplicate solves', () => {
    const personas: PersonaSpec[] = [
      {
        name: 'beginner_climber',
        userRating: 1050,
        strongTags: ['greedy', 'math'],
        weakTags: ['dp', 'graphs'],
        numEvents: 65,
      },
      {
        name: 'specialist_climber',
        userRating: 1480,
        strongTags: ['binary search', 'greedy', 'strings'],
        weakTags: ['dp', 'trees', 'data structures'],
        numEvents: 85,
      },
      {
        name: 'expert_plateau',
        userRating: 1750,
        strongTags: ['math', 'data structures', 'binary search'],
        weakTags: ['dp', 'graphs'],
        numEvents: 95,
      },
      {
        name: 'returning_after_break',
        userRating: 1520,
        strongTags: ['greedy', 'strings'],
        weakTags: ['dp', 'graphs', 'trees'],
        numEvents: 80,
        breakDaysBeforeEnd: 45,
      },
      {
        name: 'high_wa_grinder',
        userRating: 1320,
        strongTags: ['math'],
        weakTags: ['dp', 'graphs', 'data structures'],
        numEvents: 80,
        waMultiplier: 2,
      },
    ];

    const summary: Array<{ persona: string; result: TemporalBacktestResult }> = [];

    for (const spec of personas) {
      const data = simulatePersona(spec, catalog);
      const backtest = evaluateTemporalHoldout({
        userRating: spec.userRating,
        submissions: data.submissions,
        feedbackEvents: data.feedback,
        catalog,
        goal: {
          weakTopics: spec.weakTags,
          preferredMinRating: Math.max(800, spec.userRating - 150),
          preferredMaxRating: spec.userRating + 250,
        },
      });
      summary.push({ persona: spec.name, result: backtest });

      // Hard safety invariants on EVERY persona
      expect(backtest.trainSize).toBeGreaterThan(20);
      expect(backtest.testSize).toBeGreaterThan(8);
      expect(backtest.ml.duplicateSolvedRate).toBe(0);
      expect(backtest.baseline.duplicateSolvedRate).toBe(0);
      expect(Number.isFinite(backtest.ml.logLoss)).toBe(true);
      expect(Number.isFinite(backtest.ml.brierScore)).toBe(true);

      // Verify full engine end-to-end execution
      const out = trainAndRecommendOnDevice({
        handle: spec.name,
        userRating: spec.userRating,
        solvedProblems: data.solved,
        submissions: data.submissions,
        catalog,
        feedbackEvents: data.feedback,
        goal: { weakTopics: spec.weakTags },
        limit: 12,
      });
      expect(out.recommendations.length).toBeGreaterThan(0);
      expect(out.inferenceLatencyMs).toBeLessThan(200);
    }

    // Aggregate average calibration (Log-Loss & Brier) across all 5 personas should show real improvement over naive baseline!
    const avgBaseLogLoss = summary.reduce((a, s) => a + s.result.baseline.logLoss, 0) / summary.length;
    const avgMlLogLoss = summary.reduce((a, s) => a + s.result.ml.logLoss, 0) / summary.length;
    const avgBaseBrier = summary.reduce((a, s) => a + s.result.baseline.brierScore, 0) / summary.length;
    const avgMlBrier = summary.reduce((a, s) => a + s.result.ml.brierScore, 0) / summary.length;

    expect(avgMlLogLoss).toBeLessThan(avgBaseLogLoss);
    expect(avgMlBrier).toBeLessThan(avgBaseBrier);
  });
});
