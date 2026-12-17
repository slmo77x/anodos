export interface ProblemIdentifier {
  contestId?: number | null;
  problemsetName?: string | null;
  index: string;
  name?: string;
}

/**
 * Generates a stable canonical problem key independent of problem title changes.
 * Standard Codeforces contest problems use `{contestId}-{UPPER_INDEX}` (e.g. `1900-C`).
 * Gym or custom problemset entries preserve their namespace (`ps:{problemsetName}-{UPPER_INDEX}`).
 */
export function buildProblemKey(problem: ProblemIdentifier): string {
  const normalizedIndex = problem.index.trim().toUpperCase();
  if (typeof problem.contestId === 'number' && Number.isFinite(problem.contestId) && problem.contestId > 0) {
    return `${problem.contestId}-${normalizedIndex}`;
  }
  if (problem.problemsetName && problem.problemsetName.trim().length > 0) {
    return `ps:${problem.problemsetName.trim().toLowerCase()}-${normalizedIndex}`;
  }
  const fallbackSlug = (problem.name ?? 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `ext:${fallbackSlug || 'unknown'}-${normalizedIndex}`;
}

export interface ParsedProblemKey {
  contestId: number | null;
  problemsetName: string | null;
  index: string;
  isGym: boolean;
}

export function parseProblemKey(key: string): ParsedProblemKey {
  const trimmed = key.trim();
  if (trimmed.startsWith('ps:')) {
    const rest = trimmed.slice(3);
    const dashIdx = rest.lastIndexOf('-');
    const problemsetName = dashIdx > 0 ? rest.slice(0, dashIdx) : rest;
    const index = dashIdx > 0 ? rest.slice(dashIdx + 1) : '';
    return { contestId: null, problemsetName, index, isGym: false };
  }
  const match = /^(\d+)-([A-Za-z0-9]+)$/.exec(trimmed);
  if (match && match[1] && match[2]) {
    const contestId = Number.parseInt(match[1], 10);
    return {
      contestId,
      problemsetName: null,
      index: match[2].toUpperCase(),
      isGym: contestId >= 100000,
    };
  }
  return { contestId: null, problemsetName: null, index: trimmed, isGym: false };
}

/**
 * Builds the official Codeforces web URL for opening a problem directly on Codeforces.
 * ANODOS never scrapes or republishes copyrighted problem statements.
 */
export function buildCodeforcesProblemUrl(problem: {
  contestId?: number | null;
  problemsetName?: string | null;
  index: string;
}): string {
  const index = encodeURIComponent(problem.index.trim().toUpperCase());
  if (typeof problem.contestId === 'number' && problem.contestId > 0) {
    if (problem.contestId >= 100000) {
      return `https://codeforces.com/gym/${problem.contestId}/problem/${index}`;
    }
    return `https://codeforces.com/problemset/problem/${problem.contestId}/${index}`;
  }
  if (problem.problemsetName) {
    return `https://codeforces.com/problemsets/${encodeURIComponent(problem.problemsetName)}/problem/99999/${index}`;
  }
  return 'https://codeforces.com/problemset';
}

export function buildCodeforcesContestUrl(contestId: number): string {
  if (contestId >= 100000) {
    return `https://codeforces.com/gym/${contestId}`;
  }
  return `https://codeforces.com/contest/${contestId}`;
}

export function buildCodeforcesSubmissionUrl(contestId: number | null | undefined, submissionId: number): string | null {
  if (!contestId || contestId <= 0) return null;
  if (contestId >= 100000) {
    return `https://codeforces.com/gym/${contestId}/submission/${submissionId}`;
  }
  return `https://codeforces.com/contest/${contestId}/submission/${submissionId}`;
}

export function getDifficultyBucket(rating: number | null | undefined): number | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 800) {
    return null;
  }
  return Math.floor(rating / 100) * 100;
}

export function normalizeHandle(handle: string): string {
  return handle.trim().toLowerCase();
}
