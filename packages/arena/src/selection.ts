import { AppError, buildCodeforcesProblemUrl, type CatalogProblem } from '@anodos/shared';

export interface ProblemSelectionInput {
  catalog: CatalogProblem[];
  excludedProblemKeys: ReadonlySet<string>;
  difficultyMin: number;
  difficultyMax: number;
  topics?: string[];
  count: number;
  seed?: number;
}

export interface SelectedChallengeProblem {
  problemKey: string;
  contestId: number;
  problemIndex: string;
  problemOrder: number;
  name: string;
  rating: number | null;
  tags: string[];
  basePoints: number;
  url: string;
}

function deterministicHash(str: string, seed: number): number {
  let h = seed ^ 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function computeProblemBasePoints(rating: number | null): number {
  const r = rating ?? 1200;
  return Math.max(100, Math.round(100 + Math.max(0, r - 800) / 5));
}

/**
 * Selects fair, unseen Codeforces problems for an Arena challenge.
 * Strictly excludes any problem solved by ANY participant.
 */
export function selectChallengeProblems(input: ProblemSelectionInput): SelectedChallengeProblem[] {
  const wantedTopics = new Set((input.topics ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean));
  const seed = input.seed ?? Date.now();

  const filterPool = (useTopics: boolean, expandBand: number) =>
    input.catalog.filter((p) => {
      if (input.excludedProblemKeys.has(p.problemKey)) return false;
      if (p.rating === null) return false;
      if (p.rating < input.difficultyMin - expandBand || p.rating > input.difficultyMax + expandBand) {
        return false;
      }
      if (useTopics && wantedTopics.size > 0) {
        const lowerTags = p.tags.map((t) => t.trim().toLowerCase());
        if (!lowerTags.some((t) => wantedTopics.has(t))) return false;
      }
      return true;
    });

  // Strict match first; if too narrow, gracefully relax topic filter or +/-100 rating while NEVER admitting already-solved problems
  let pool = filterPool(true, 0);
  if (pool.length < input.count && wantedTopics.size > 0) {
    pool = filterPool(false, 0);
  }
  if (pool.length < input.count) {
    pool = filterPool(false, 200);
  }

  if (pool.length < input.count) {
    throw new AppError(
      'CONFLICT',
      `Not enough unseen problems available in difficulty range ${input.difficultyMin}–${input.difficultyMax} (found ${pool.length}, needed ${input.count}). Try widening difficulty or syncing catalog.`,
      409,
    );
  }

  // Deterministic pseudo-random shuffle seeded per match
  const shuffled = [...pool].sort(
    (a, b) => deterministicHash(a.problemKey, seed) - deterministicHash(b.problemKey, seed),
  );

  // Pick requested count and sort by ascending difficulty so match flows naturally from A -> C
  const chosen = shuffled
    .slice(0, input.count)
    .sort((a, b) => (a.rating ?? 1200) - (b.rating ?? 1200) || a.problemKey.localeCompare(b.problemKey));

  return chosen.map((p, idx) => ({
    problemKey: p.problemKey,
    contestId: p.contestId,
    problemIndex: p.problemIndex,
    problemOrder: idx + 1,
    name: p.name,
    rating: p.rating,
    tags: p.tags,
    basePoints: computeProblemBasePoints(p.rating),
    url: buildCodeforcesProblemUrl({ contestId: p.contestId, index: p.problemIndex }),
  }));
}
