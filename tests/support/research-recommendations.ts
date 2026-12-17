import type { CatalogProblem, CfSubmissionRecord, SolvedProblemRecord } from '@anodos/shared';
import type { MlFeedbackEventRecord } from '@anodos/local-core';
import { trainAndRecommendOnDevice } from '@anodos/ml';
import { computeRecommendations } from '@anodos/training';
import { buildAdaptivePath, rankAdaptive, suggestAdaptivePath, type ResearchInput } from './adaptive-coach.js';

const tags = ['graphs', 'dp', 'math', 'greedy', 'trees', 'strings', 'binary search', 'implementation'];
const cases = [
  { name: 'new', rating: 1000, attempts: 0, shift: 0 },
  { name: 'sparse', rating: 1200, attempts: 8, shift: 0 },
  { name: 'expert', rating: 2300, attempts: 175, shift: 0 },
  { name: 'improving', rating: 1450, attempts: 160, shift: 170 },
  { name: 'weak_topic', rating: 1550, attempts: 150, shift: 0 },
  { name: 'missing', rating: 1500, attempts: 125, shift: 0 },
  { name: 'imbalanced', rating: 1600, attempts: 150, shift: 0 },
  { name: 'drift', rating: 1550, attempts: 150, shift: -230 },
];
const initialTime = 1_735_000_000;

function random(seed: number) {
  return () => {
    seed = (Math.imul(1_664_525, seed) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  };
}

function problem(id: number, rating: number | null, topic: string, missingTags = false): CatalogProblem {
  return {
    contestId: id, problemIndex: 'A', problemKey: `${id}-A`, name: `Synthetic ${id}`,
    rating, tags: missingTags ? [] : [topic], solvedCount: 600 + (id % 81) * 133,
  };
}

function submission(p: CatalogProblem, cfSubmissionId: number, creationTimeSeconds: number, verdict: string): CfSubmissionRecord {
  return {
    cfSubmissionId, creationTimeSeconds, verdict, contestId: p.contestId,
    problemIndex: p.problemIndex, problemKey: p.problemKey, problemName: p.name,
    problemRating: p.rating, tags: p.tags, participantType: 'PRACTICE',
    programmingLanguage: 'Synthetic',
  };
}

function solved(s: CfSubmissionRecord): SolvedProblemRecord {
  return {
    problemKey: s.problemKey, contestId: s.contestId, problemIndex: s.problemIndex,
    problemName: s.problemName, problemRating: s.problemRating, tags: s.tags,
    firstAcceptedAt: s.creationTimeSeconds, firstSubmissionId: s.cfSubmissionId,
    attemptsBeforeAc: 0, totalAttempts: 1, isUpsolve: true,
  };
}

export function rankMetrics(keys: string[], relevant: ReadonlyMap<string, number>) {
  const gain = (index: number) => 1 / Math.log2(index + 2);
  const selected = keys.slice(0, 10);
  const seen = new Set<string>();
  const dcg = selected.reduce((sum, key, i) => {
    if (seen.has(key)) return sum;
    seen.add(key);
    return sum + (relevant.get(key) ?? 0) * gain(i);
  }, 0);
  const ideal = [...relevant.values()].sort((a, b) => b - a).slice(0, 10)
    .reduce((sum, value, i) => sum + value * gain(i), 0);
  return { ndcg: ideal ? dcg / ideal : null, hit: ideal ? Number(dcg > 0) : null, returned: selected.length };
}

type Persona = (typeof cases)[number];
export function replayInput(seed: number, persona: Persona, balancedHistory: boolean, widerBand: boolean) {
  const rng = random(seed);
  const history: CfSubmissionRecord[] = [];
  const solvedProblems: SolvedProblemRecord[] = [];
  for (let i = 0; i < persona.attempts; i++) {
    const topic = tags[i % tags.length]!;
    const difficultySlot = (i + (balancedHistory ? Math.floor(i / tags.length) : 0)) % 8;
    const p = problem(2000 + i, persona.rating + (difficultySlot - 4) * 75, topic);
    const time = initialTime + i * 3600;
    const effective = persona.rating + (persona.name === 'improving' ? 2 * i - 220 : 0) -
      (persona.name === 'weak_topic' && topic === 'dp' ? 320 : 0);
    const pSolve = 1 / (1 + Math.exp((p.rating! - effective) / 140));
    if (rng() < pSolve * (persona.name === 'imbalanced' ? .36 : 1)) {
      const sub = submission(p, 2 * i + 1, time, 'OK');
      history.push(sub);
      solvedProblems.push(solved(sub));
    } else {
      history.push(submission(p, 2 * i, time, 'WRONG_ANSWER'),
        submission(p, 2 * i + 1, time + 30, 'TIME_LIMIT_EXCEEDED'));
    }
  }

  const goalTopics = persona.name === 'weak_topic' ? ['dp'] : ['graphs', 'dp', 'math'];
  const catalog = Array.from({ length: 144 }, (_, i) =>
    problem(3000 + i, persona.name === 'missing' && i % 10 === 0
      ? null : persona.rating + (i % 8 - 3) * 85,
    tags[Math.floor(i / 8) % tags.length]!, persona.name === 'missing' && i % 13 === 0));
  const input: ResearchInput = {
    handle: `synthetic-${persona.name}`, userRating: persona.rating, solvedProblems,
    submissions: history, catalog, feedbackEvents: [],
    goal: { weakTopics: goalTopics,
      preferredMinRating: Math.max(800, persona.rating - (widerBand ? 400 : 200)),
      preferredMaxRating: persona.rating + 300 },
    limit: 10, nowSec: initialTime + (persona.attempts + 1) * 3600,
  };
  const relevant = new Map<string, number>();
  const expected = new Map<string, number>();
  for (const p of catalog) {
    if (p.rating === null) continue;
    const weakPenalty = persona.name === 'weak_topic' && p.tags.includes('dp') ? 220 : 0;
    const gap = p.rating - (persona.rating + persona.shift - weakPenalty);
    const solveProbability = 1 / (1 + Math.exp(gap / 150));
    const isUseful = p.tags.some((tag) => goalTopics.includes(tag)) && gap >= -150 && gap <= 250;
    if (isUseful) {
      expected.set(p.problemKey, solveProbability);
      if (rng() < solveProbability) relevant.set(p.problemKey, 1);
    }
  }
  return { input, relevant, expected };
}

export function evaluateAdaptiveReplay(seed: number, name: string, balancedHistory: boolean, widerBand: boolean) {
  const persona = cases.find((row) => row.name === name);
  if (!persona) throw new Error('Unknown synthetic persona');
  const { input, relevant, expected } = replayInput(seed, persona, balancedHistory, widerBand);
  // Every ranking shares the same catalog and snapshot. Label maps stay outside the rankers.
  // Keep the historical comparator fixed for reproducible regression analysis.
  const production = trainAndRecommendOnDevice(input,'3.2');
  const current = trainAndRecommendOnDevice(input);
  const rules = computeRecommendations(input);
  const adaptive = rankAdaptive(input);
  const pool = computeRecommendations({ ...input, limit: Math.max(45, (input.limit ?? 10) * 3) });
  const accepted = new Set(input.solvedProblems.map((row) => row.problemKey));
  const candidateMap = new Map(input.catalog.filter((row) => !accepted.has(row.problemKey))
    .map((row) => [row.problemKey, row]));
  const rulePool = new Set(pool.map((row) => row.problemKey));
  const historyRatings = [...new Set(input.submissions.filter((row) => row.tags.includes('dp'))
    .flatMap((row) => row.problemRating == null ? [] : [row.problemRating]))].sort((a, b) => a - b);
  const dp = production.topicMasteries.find((row) => row.tag === 'dp');
  const selected = (rows: { problemKey: string }[]) => {
    const keys = rows.map((row) => row.problemKey);
    return {
      sampled: rankMetrics(keys, relevant), expected: rankMetrics(keys, expected),
      dp: keys.filter((key) => candidateMap.get(key)?.tags.includes('dp')).length,
      distinctTopics: new Set(keys.flatMap((key) => candidateMap.get(key)?.tags ?? [])).size,
      meanRating: keys.length ? keys.reduce((total, key) => total + (candidateMap.get(key)?.rating ?? 0), 0) / keys.length : null,
      solved: keys.filter((key) => accepted.has(key)).length,
    };
  };
  return {
    seed, name, balancedHistory, widerBand,
    audit: {
      historyDpRatings: historyRatings,
      dpMastery: dp?.masteryRating ?? null, dpAttempts: dp?.attemptsCount ?? 0,
      estimatedGap: dp ? persona.rating - dp.masteryRating : null,
      evaluationDpMastery: persona.name === 'weak_topic' ? persona.rating - 220 : null,
      dpCandidates: [...candidateMap.values()].filter((row) => row.tags.includes('dp')).length,
      relevant: relevant.size, expectedCandidates: expected.size,
      relevantOutOfBand: [...relevant.keys()].filter((key) => {
        const rating = candidateMap.get(key)?.rating;
        return rating == null || rating < input.goal!.preferredMinRating! || rating > input.goal!.preferredMaxRating!;
      }).length,
      relevantInPool: [...relevant.keys()].filter((key) => rulePool.has(key)).length,
      expectedInPool: [...expected.keys()].filter((key) => rulePool.has(key)).length,
      relevantDetails: [...relevant].map(([key]) => {
        const fromPool = pool.find((row) => row.problemKey === key);
        return { rating: candidateMap.get(key)?.rating, poolPosition: fromPool ? pool.indexOf(fromPool) + 1 : null,
          rulesScore: fromPool?.score ?? null };
      }),
      productionDp: production.recommendations.filter((row) => row.tags.includes('dp')).map((row) => ({
        rating: row.rating, base: row.baselineScore, model: row.mlScore, blend: row.blendedScore,
      })),
      alpha: production.alpha, stage: production.stage,
    },
    production: selected(production.recommendations), current: selected(current.recommendations), rules: selected(rules), adaptive: selected(adaptive),
    adaptiveExamples: name === 'weak_topic' ? adaptive.map(({ name, rating, targetTag, solve, components, evidence, diversityPenalty }) =>
      ({ name, rating, targetTag, solve, components, evidence, diversityPenalty })) : [],
  };
}

export function exercisePath() {
  const persona = cases.find((row) => row.name === 'weak_topic')!;
  const { input } = replayInput(29, persona, true, false);
  const first = suggestAdaptivePath(input);
  if (!first || first.checkpoint.topic !== 'dp') throw new Error('The weak-topic fixture must select DP.');
  const withOutcomes = (source: ResearchInput, assigned: string[], verdict: string) => ({
    ...source, nowSec: source.nowSec + 500,
    submissions: [...source.submissions, ...assigned.slice(0, 2).map((key, i) =>
      submission(source.catalog.find((row) => row.problemKey === key)!, 91_000 + source.nowSec + i,
        source.nowSec + 20 + i, verdict))],
  });
  const afterSolve = withOutcomes(input, first.checkpoint.assigned, 'OK');
  const moved = buildAdaptivePath(afterSolve, 'dp', first.checkpoint);
  const afterHard = withOutcomes(afterSolve, moved.checkpoint.assigned, 'WRONG_ANSWER');
  const revised = buildAdaptivePath(afterHard, 'dp', moved.checkpoint);
  return [first, moved, revised];
}
