import {
  buildCausalTrainingStream, computeTagDecay, expectedEloProbability, normalizeTag,
  type OnDeviceMlEngineInput, type TopicMasteryState,
} from '@anodos/ml';

export type ResearchInput = OnDeviceMlEngineInput & {
  nowSec: number;
  contestTopics?: string[];
};

const day = 86_400;
const bound = (value: number) => Math.max(0, Math.min(1, value));
const weights = {
  solve: 10, challenge: 28, weakness: 27, goal: 18, repeatError: 7, revision: 6, contest: 10,
} as const;

interface Candidate {
  problemKey: string;
  name: string;
  rating: number;
  targetTag: string;
  solve: number;
  baseScore: number;
  components: Record<keyof typeof weights, number>;
  evidence: {
    supportedMastery: number | null;
    topicAttempts: number;
    weakGap: number | null;
    trend: number | null;
    repeated: { verdict: string; distinctProblems: number } | null;
    belowPreferred: boolean;
    preferredMin: number;
    repeatPenalty: number;
  };
}

function context(input: ResearchInput) {
  const submissions = input.submissions.filter((row) => row.creationTimeSeconds < input.nowSec);
  const collect = (cutoffSec: number) => buildCausalTrainingStream({
    userRating: input.userRating, submissions, feedbackEvents: [], goal: input.goal, cutoffSec,
  }).finalContext;
  const recent = collect(input.nowSec);
  const earliest = submissions.reduce((first, row) => Math.min(first, row.creationTimeSeconds), input.nowSec);
  const lookback = Math.min(14 * day, Math.ceil((input.nowSec - earliest) / 2));
  const earlier = collect(input.nowSec - lookback);
  const solved = new Set([...recent.solvedKeys,
    ...input.solvedProblems.filter((row) => row.firstAcceptedAt < input.nowSec).map((row) => row.problemKey)]);
  const distinctRecentErrors = new Map<string, Map<string, Set<string>>>();
  for (const row of submissions) {
    if (row.creationTimeSeconds < input.nowSec - 14 * day || solved.has(row.problemKey)) continue;
    if (row.verdict !== 'WRONG_ANSWER' && row.verdict !== 'TIME_LIMIT_EXCEEDED' &&
        row.verdict !== 'RUNTIME_ERROR' && row.verdict !== 'MEMORY_LIMIT_EXCEEDED') continue;
    for (const tag of new Set(row.tags.map(normalizeTag))) {
      const verdicts = distinctRecentErrors.get(tag) ?? new Map<string, Set<string>>();
      const problems = verdicts.get(row.verdict) ?? new Set<string>();
      problems.add(row.problemKey);
      verdicts.set(row.verdict, problems);
      distinctRecentErrors.set(tag, verdicts);
    }
  }
  return { recent, earlier, solved, distinctRecentErrors };
}

function supported(mastery: TopicMasteryState | undefined): mastery is TopicMasteryState {
  return Boolean(mastery && mastery.attemptsCount >= 5);
}

export function rankAdaptive(input: ResearchInput) {
  return rankCandidates(input, context(input));
}

function rankCandidates(input: ResearchInput, { recent, earlier, solved, distinctRecentErrors }: ReturnType<typeof context>) {
  const general = recent.userRating;
  const goals = new Set((input.goal?.weakTopics ?? []).map(normalizeTag));
  const contest = new Set(input.contestTopics?.map(normalizeTag));
  const preferredMin = input.goal?.preferredMinRating ?? Math.max(800, general - 150);
  const preferredMax = input.goal?.preferredMaxRating ?? Math.min(3500, general + 250);
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  for (const problem of input.catalog) {
    const rating = problem.rating;
    if (rating === null || !Number.isFinite(rating) || rating < 800 || solved.has(problem.problemKey) ||
        seen.has(problem.problemKey) || rating > preferredMax) continue;
    seen.add(problem.problemKey);
    const tags = [...new Set(problem.tags.map(normalizeTag).filter(Boolean))];
    const matched = tags.map((tag) => recent.masteries.get(tag)).filter(supported);
    const weakest = matched.reduce<TopicMasteryState | undefined>(
      (min, record) => !min || record.masteryRating < min.masteryRating ? record : min, undefined,
    );
    const weakGap = weakest ? general - weakest.masteryRating : 0;
    const weakTag = weakest && weakGap >= 80 ? weakest : undefined;
    const targetTag = weakTag?.tag ?? tags.find((tag) => goals.has(tag)) ?? tags[0] ?? 'general';
    if (rating < preferredMin && (!weakTag || rating < Math.max(800, weakTag.masteryRating - 130))) continue;
    const mastery = weakest?.masteryRating ?? general;
    const previous = weakest ? earlier.masteries.get(weakest.tag) : undefined;
    const trend = weakest && supported(previous) && weakest.attemptsCount > previous.attemptsCount
      ? mastery - previous.masteryRating : null;
    const error = [...(distinctRecentErrors.get(targetTag) ?? [])]
      .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))[0];
    const repeated = error && error[1].size >= 2 ? { verdict: error[0], distinctProblems: error[1].size } : null;
    const contestMatch = tags.some((tag) => contest.has(tag));
    const solve = expectedEloProbability(mastery, rating);
    const target = contestMatch ? .68 : .62;
    const challenge = bound(1 - Math.abs(solve - target) / .55);
    const components = {
      solve: weights.solve * solve,
      challenge: weights.challenge * challenge,
      weakness: weights.weakness * bound((weakGap - 75) / 300) * challenge,
      goal: weights.goal * Number(tags.some((tag) => goals.has(tag))),
      repeatError: weights.repeatError * bound((repeated?.distinctProblems ?? 0) / 4) * challenge,
      revision: weakest ? weights.revision * Math.max(computeTagDecay(weakest, input.nowSec), bound(-(trend ?? 0) / 170)) : 0,
      contest: weights.contest * Number(contestMatch) * challenge,
    };
    const repeatPenalty = input.previouslyRecommendedKeys?.has(problem.problemKey) ? 12 : 0;
    const baseScore = Object.values(components).reduce((a, b) => a + b, 0) - repeatPenalty;
    candidates.push({
      problemKey: problem.problemKey, name: problem.name, rating, targetTag, solve, baseScore, components,
      evidence: { supportedMastery: weakest?.masteryRating ?? null, topicAttempts: weakest?.attemptsCount ?? 0,
        weakGap: weakGap >= 80 ? weakGap : null, trend, repeated, belowPreferred: rating < preferredMin,
        preferredMin, repeatPenalty },
    });
  }
  const ranked = [];
  const counts = new Map<string, number>();
  while (candidates.length && ranked.length < (input.limit ?? 10)) {
    const score = (candidate: Candidate) =>
      candidate.baseScore - 7 * (counts.get(candidate.targetTag) ?? 0);
    candidates.sort((a, b) => score(b) - score(a) || a.problemKey.localeCompare(b.problemKey));
    const picked = candidates.shift()!;
    ranked.push({ ...picked, score: score(picked), diversityPenalty: picked.baseScore - score(picked) });
    counts.set(picked.targetTag, (counts.get(picked.targetTag) ?? 0) + 1);
  }
  return ranked;
}

const levels = ['foundation', 'practice', 'stretch'] as const;
type Level = 0 | 1 | 2;
export interface AdaptivePath {
  topic: string;
  stage: Level;
  startedAt: number;
  anchor: number;
  complete: boolean;
  assigned: string[];
}

export function suggestAdaptivePath(input: ResearchInput) {
  const profile = context(input);
  const { recent } = profile;
  const goals = new Set((input.goal?.weakTopics ?? []).map(normalizeTag));
  const focus = [...recent.masteries.values()]
    .filter((record) => supported(record) && recent.userRating - record.masteryRating >= 80)
    .sort((a, b) => Number(goals.has(b.tag)) - Number(goals.has(a.tag)) || a.masteryRating - b.masteryRating);
  for (const record of focus) {
    const path = advancePath(input, record.tag, profile);
    if (path.checkpoint.assigned.length) return path;
  }
  return null;
}

export function buildAdaptivePath(input: ResearchInput, requestedTopic: string, previous?: AdaptivePath) {
  const topic = normalizeTag(requestedTopic);
  return advancePath(input, topic, context(input), previous);
}

function advancePath(input: ResearchInput, topic: string, profile: ReturnType<typeof context>, previous?: AdaptivePath) {
  if (!topic) throw new Error('A target topic is required.');
  if (previous && (previous.topic !== topic || previous.startedAt > input.nowSec)) {
    throw new Error('The path checkpoint belongs to a different topic or timestamp.');
  }
  const { recent, solved } = profile;
  const mastery = recent.masteries.get(topic);
  const anchor = previous?.anchor ?? Math.max(800, Math.round(
    (supported(mastery) ? mastery.masteryRating : recent.userRating) / 25,
  ) * 25);
  let stage: Level = previous?.stage ?? 0;
  let startedAt = previous?.startedAt ?? input.nowSec;
  let complete = previous?.complete ?? false;
  const assigned = new Set(previous?.assigned);
  const observed = new Map<string, boolean>();
  for (const row of input.submissions) {
    if (!assigned.has(row.problemKey) || row.creationTimeSeconds < startedAt ||
        row.creationTimeSeconds >= input.nowSec || !row.verdict || row.verdict === 'TESTING' ||
        row.verdict === 'SKIPPED' || row.verdict === 'COMPILATION_ERROR') continue;
    observed.set(row.problemKey, observed.get(row.problemKey) === true || row.verdict === 'OK');
  }
  const successes = [...observed.values()].filter(Boolean).length;
  const struggles = observed.size - successes;
  if (!complete && successes >= 2) {
    if (stage === 2) complete = true;
    else stage = (stage + 1) as Level;
  } else if (!complete && struggles >= 2 && stage > 0) {
    stage = (stage - 1) as Level;
  }
  if (stage !== (previous?.stage ?? 0)) startedAt = input.nowSec;
  const ladder = levels.map((level, index) => {
    const center = anchor + 175 * index - 25;
    const min = Math.max(800, center - 85);
    const max = center + 85;
    const catalog = input.catalog.filter((problem) => problem.tags.some((tag) => normalizeTag(tag) === topic) &&
      problem.rating !== null && problem.rating >= min && problem.rating <= max && !solved.has(problem.problemKey))
      .map((problem) => ({ ...problem, tags: [topic] }));
    const suggestions = rankCandidates({ ...input, catalog, limit: 3,
      goal: { ...input.goal, weakTopics: [topic], preferredMinRating: min, preferredMaxRating: max },
    }, profile).map(({ name, problemKey, rating, solve }) => ({ name, problemKey, rating, solve }));
    return { level, min, max, suggestions };
  });
  const current = ladder[stage]!;
  const assignedNext = complete ? [] : stage === previous?.stage
    ? [...new Set([...assigned, ...current.suggestions.map((row) => row.problemKey)])]
    : current.suggestions.map((row) => row.problemKey);
  return {
    checkpoint: { topic, stage, startedAt, anchor, complete, assigned: assignedNext } satisfies AdaptivePath,
    evidence: { topicAttempts: mastery?.attemptsCount ?? 0, supportedEstimate: supported(mastery), successes, struggles },
    ladder,
  };
}
