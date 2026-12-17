import type {
  CfApiContest,
  CfApiProblem,
  CfApiProblemStatistics,
  CfApiRatingChange,
  CfApiSubmission,
  CfApiUser,
} from './types.js';

/**
 * Deterministic Codeforces API Fixtures for unit, integration, and E2E testing.
 * Ensures repeatable tests without exhausting Codeforces API quotas.
 */

export const FIXTURE_USERS: Record<string, CfApiUser> = {
  alex_cp: {
    handle: 'alex_cp',
    firstName: 'Alex',
    lastName: 'K.',
    country: 'Greece',
    city: 'Athens',
    organization: 'NTUA',
    contribution: 18,
    rank: 'expert',
    rating: 1685,
    maxRank: 'expert',
    maxRating: 1742,
    lastOnlineTimeSeconds: 1763500000,
    registrationTimeSeconds: 1672531200,
    friendOfCount: 42,
    avatar: 'https://userpic.codeforces.org/no-avatar.jpg',
    titlePhoto: 'https://userpic.codeforces.org/no-title.jpg',
  },
  maya_dev: {
    handle: 'maya_dev',
    firstName: 'Maya',
    lastName: 'H.',
    country: 'Jordan',
    city: 'Amman',
    organization: 'PSUT',
    contribution: 9,
    rank: 'specialist',
    rating: 1490,
    maxRank: 'specialist',
    maxRating: 1545,
    lastOnlineTimeSeconds: 1763490000,
    registrationTimeSeconds: 1704067200,
    friendOfCount: 19,
    avatar: 'https://userpic.codeforces.org/no-avatar.jpg',
    titlePhoto: 'https://userpic.codeforces.org/no-title.jpg',
  },
  newbie_zero: {
    handle: 'newbie_zero',
    contribution: 0,
    friendOfCount: 0,
    registrationTimeSeconds: 1763000000,
    avatar: 'https://userpic.codeforces.org/no-avatar.jpg',
    titlePhoto: 'https://userpic.codeforces.org/no-title.jpg',
  },
};

export const FIXTURE_RATING_HISTORY: Record<string, CfApiRatingChange[]> = {
  alex_cp: [
    { contestId: 1850, contestName: 'Codeforces Round 886 (Div. 4)', handle: 'alex_cp', rank: 1420, ratingUpdateTimeSeconds: 1690000000, oldRating: 0, newRating: 1210 },
    { contestId: 1872, contestName: 'Codeforces Round 895 (Div. 3)', handle: 'alex_cp', rank: 980, ratingUpdateTimeSeconds: 1694000000, oldRating: 1210, newRating: 1365 },
    { contestId: 1900, contestName: 'Codeforces Round 911 (Div. 2)', handle: 'alex_cp', rank: 740, ratingUpdateTimeSeconds: 1701000000, oldRating: 1365, newRating: 1495 },
    { contestId: 1920, contestName: 'Codeforces Round 919 (Div. 2)', handle: 'alex_cp', rank: 520, ratingUpdateTimeSeconds: 1705000000, oldRating: 1495, newRating: 1620 },
    { contestId: 1955, contestName: 'Codeforces Round 938 (Div. 3)', handle: 'alex_cp', rank: 210, ratingUpdateTimeSeconds: 1712500000, oldRating: 1620, newRating: 1742 },
    { contestId: 1980, contestName: 'Codeforces Round 950 (Div. 3)', handle: 'alex_cp', rank: 890, ratingUpdateTimeSeconds: 1717400000, oldRating: 1742, newRating: 1685 },
  ],
  maya_dev: [
    { contestId: 1900, contestName: 'Codeforces Round 911 (Div. 2)', handle: 'maya_dev', rank: 1800, ratingUpdateTimeSeconds: 1701000000, oldRating: 0, newRating: 1310 },
    { contestId: 1955, contestName: 'Codeforces Round 938 (Div. 3)', handle: 'maya_dev', rank: 690, ratingUpdateTimeSeconds: 1712500000, oldRating: 1310, newRating: 1490 },
  ],
  newbie_zero: [],
};

export const FIXTURE_CATALOG_PROBLEMS: CfApiProblem[] = [
  { contestId: 1900, index: 'A', name: 'Cover in Water', rating: 800, tags: ['constructive algorithms', 'greedy', 'implementation'] },
  { contestId: 1900, index: 'B', name: 'Laura and Operations', rating: 900, tags: ['dp', 'math'] },
  { contestId: 1900, index: 'C', name: 'Anji Binary Tree', rating: 1300, tags: ['dfs and similar', 'dp', 'trees'] },
  { contestId: 1900, index: 'D', name: 'Small GCD', rating: 2000, tags: ['math', 'number theory'] },
  { contestId: 1920, index: 'A', name: 'Satisfying Constraints', rating: 800, tags: ['greedy', 'math'] },
  { contestId: 1920, index: 'B', name: 'Summation Game', rating: 1100, tags: ['games', 'greedy', 'sortings'] },
  { contestId: 1920, index: 'C', name: 'Partitioning the Array', rating: 1600, tags: ['brute force', 'math', 'number theory'] },
  { contestId: 1955, index: 'C', name: 'Inhabitant of the Deep Sea', rating: 1300, tags: ['greedy', 'implementation', 'math'] },
  { contestId: 1955, index: 'D', name: 'Inaccurate Subsequence Search', rating: 1400, tags: ['data structures', 'two pointers'] },
  { contestId: 1955, index: 'E', name: 'Long Inversions', rating: 1700, tags: ['data structures', 'greedy'] },
  { contestId: 1980, index: 'C', name: 'Sofia and the Lost Operations', rating: 1300, tags: ['data structures', 'implementation'] },
  { contestId: 1980, index: 'D', name: 'GCD-sequence', rating: 1400, tags: ['greedy', 'math', 'number theory'] },
  { contestId: 1980, index: 'E', name: 'Permutation of Rows and Columns', rating: 1600, tags: ['constructive algorithms', 'graphs', 'implementation'] },
  { contestId: 1995, index: 'B1', name: 'Bouquet Easy', rating: 1100, tags: ['binary search', 'greedy', 'two pointers'] },
  { contestId: 1995, index: 'C', name: 'Squaring', rating: 1800, tags: ['binary search', 'greedy', 'math'] },
  { contestId: 2000, index: 'C', name: 'Numeric String Template', rating: 1000, tags: ['data structures', 'strings'] },
  { contestId: 2000, index: 'D', name: 'Right Left Wrong', rating: 1200, tags: ['greedy', 'two pointers'] },
  { contestId: 2000, index: 'E', name: 'Photoshoot for Gorillas', rating: 1400, tags: ['combinatorics', 'data structures', 'greedy'] },
  { contestId: 2000, index: 'F', name: 'Color Rows and Columns', rating: 1900, tags: ['dp', 'greedy'] },
  { contestId: 2004, index: 'D', name: 'Colored Portals', rating: 1600, tags: ['binary search', 'graphs', 'shortest paths'] },
  { contestId: 2008, index: 'E', name: 'Alternating String', rating: 1500, tags: ['dp', 'strings'] },
  { contestId: 2008, index: 'F', name: 'Sakurako Box', rating: 1400, tags: ['combinatorics', 'math'] },
  { contestId: 2010, index: 'C2', name: 'Message Transmission Error', rating: 1700, tags: ['hashing', 'strings'] },
  { contestId: 2014, index: 'E', name: 'Rendez-vous de Marian et Robin', rating: 1800, tags: ['graphs', 'shortest paths'] },
  { contestId: 2020, index: 'C', name: 'Bitwise Balancing', rating: 1400, tags: ['bitmasks', 'constructive algorithms'] },
  { contestId: 2020, index: 'D', name: 'Connect the Dots', rating: 1800, tags: ['dp', 'dsu', 'graphs'] },
  { contestId: 2025, index: 'C', name: 'New Game', rating: 1300, tags: ['binary search', 'two pointers'] },
  { contestId: 2025, index: 'D', name: 'Attribute Checks', rating: 1800, tags: ['binary search', 'data structures', 'dp'] },
  { contestId: 2030, index: 'D', name: 'QED Favorite Permutation', rating: 1600, tags: ['data structures', 'greedy'] },
  { contestId: 2033, index: 'E', name: 'Sakurako Kosuke and the Permutation', rating: 1400, tags: ['dfs and similar', 'graphs', 'trees'] },
  { contestId: 2040, index: 'C', name: 'Ordered Permutations', rating: 1600, tags: ['bitmasks', 'combinatorics'] },
  { contestId: 2050, index: 'E', name: 'Three Strings', rating: 1500, tags: ['dp', 'strings'] },
  { contestId: 2050, index: 'F', name: 'Maximum modulo equality', rating: 1700, tags: ['data structures', 'math', 'number theory'] },
  { contestId: 2060, index: 'E', name: 'Graph Composition', rating: 1500, tags: ['dfs and similar', 'dsu', 'graphs'] },
  { contestId: 2065, index: 'E', name: 'Skibidus and Rizz', rating: 1600, tags: ['constructive algorithms', 'greedy', 'strings'] },
  { contestId: 2070, index: 'C', name: 'Limited Repainting', rating: 1500, tags: ['binary search', 'greedy'] },
  { contestId: 2070, index: 'D', name: 'Tree Jumps', rating: 1600, tags: ['dfs and similar', 'dp', 'trees'] },
  { contestId: 2072, index: 'E', name: 'Do You Love Your Hero', rating: 1500, tags: ['constructive algorithms', 'math'] },
  { contestId: 2075, index: 'C', name: 'Two Colors', rating: 1500, tags: ['binary search', 'combinatorics', 'two pointers'] },
  { contestId: 2080, index: 'A', name: 'Unrated Warmup', tags: [] },
];

export const FIXTURE_CATALOG_STATS: CfApiProblemStatistics[] = FIXTURE_CATALOG_PROBLEMS.map((p, i) => ({
  contestId: p.contestId,
  index: p.index,
  solvedCount: Math.max(400, 18000 - i * 350),
}));

export function buildFixtureSubmissions(handle: string, anchorUnixSeconds: number): CfApiSubmission[] {
  if (handle.toLowerCase() === 'newbie_zero') return [];
  const day = 86400;
  const sub = (
    id: number,
    problem: CfApiProblem,
    verdict: string,
    daysAgo: number,
    participantType: string = 'PRACTICE',
  ): CfApiSubmission => ({
    id,
    contestId: problem.contestId,
    creationTimeSeconds: anchorUnixSeconds - daysAgo * day - 3600 + (id % 3600),
    problem,
    author: { members: [{ handle }], participantType },
    programmingLanguage: 'C++20 (GCC 13-64)',
    verdict,
  });

  if (handle.toLowerCase() === 'maya_dev') {
    return [
      sub(2001, FIXTURE_CATALOG_PROBLEMS[0]!, 'OK', 0, 'PRACTICE'),
      sub(2002, FIXTURE_CATALOG_PROBLEMS[1]!, 'OK', 1, 'PRACTICE'),
      sub(2003, FIXTURE_CATALOG_PROBLEMS[4]!, 'OK', 2, 'PRACTICE'),
      sub(2004, FIXTURE_CATALOG_PROBLEMS[15]!, 'OK', 4, 'PRACTICE'),
      sub(2005, FIXTURE_CATALOG_PROBLEMS[16]!, 'WRONG_ANSWER', 1, 'PRACTICE'),
    ];
  }

  // Rich submission set for alex_cp covering streaks, duplicates, upsolves, WAs, TLEs, and unrated problem
  return [
    sub(1001, FIXTURE_CATALOG_PROBLEMS[0]!, 'OK', 0, 'PRACTICE'),
    sub(1002, FIXTURE_CATALOG_PROBLEMS[0]!, 'OK', 0, 'PRACTICE'), // duplicate AC on same problem
    sub(1003, FIXTURE_CATALOG_PROBLEMS[2]!, 'WRONG_ANSWER', 0, 'PRACTICE'),
    sub(1004, FIXTURE_CATALOG_PROBLEMS[2]!, 'OK', 0, 'PRACTICE'), // upsolve of contest 1900
    sub(1005, FIXTURE_CATALOG_PROBLEMS[4]!, 'OK', 1, 'CONTESTANT'),
    sub(1006, FIXTURE_CATALOG_PROBLEMS[5]!, 'OK', 1, 'PRACTICE'), // upsolve of contest 1920
    sub(1007, FIXTURE_CATALOG_PROBLEMS[7]!, 'OK', 2, 'CONTESTANT'),
    sub(1008, FIXTURE_CATALOG_PROBLEMS[8]!, 'TIME_LIMIT_EXCEEDED', 2, 'PRACTICE'),
    sub(1009, FIXTURE_CATALOG_PROBLEMS[8]!, 'OK', 2, 'PRACTICE'), // upsolve of contest 1955
    sub(1010, FIXTURE_CATALOG_PROBLEMS[10]!, 'OK', 3, 'CONTESTANT'),
    sub(1011, FIXTURE_CATALOG_PROBLEMS[11]!, 'OK', 4, 'PRACTICE'),
    sub(1012, FIXTURE_CATALOG_PROBLEMS[13]!, 'OK', 6, 'PRACTICE'),
    sub(1013, FIXTURE_CATALOG_PROBLEMS[15]!, 'OK', 7, 'PRACTICE'),
    sub(1014, FIXTURE_CATALOG_PROBLEMS[16]!, 'OK', 8, 'PRACTICE'),
    sub(1015, FIXTURE_CATALOG_PROBLEMS[17]!, 'WRONG_ANSWER', 1, 'PRACTICE'), // unsolved attempt (candidate for coach!)
    sub(1016, FIXTURE_CATALOG_PROBLEMS[18]!, 'WRONG_ANSWER', 2, 'PRACTICE'), // unsolved DP attempt
    sub(1017, FIXTURE_CATALOG_PROBLEMS[39]!, 'OK', 9, 'PRACTICE'), // unrated / untagged problem
  ];
}

export const FIXTURE_CONTESTS: CfApiContest[] = [
  { id: 2090, name: 'Codeforces Round 1012 (Div. 2)', type: 'CF', phase: 'BEFORE', durationSeconds: 7200, startTimeSeconds: 1800000000 },
  { id: 2085, name: 'Educational Codeforces Round 177 (Rated for Div. 2)', type: 'ICPC', phase: 'FINISHED', durationSeconds: 7200, startTimeSeconds: 1762000000 },
  { id: 1980, name: 'Codeforces Round 950 (Div. 3)', type: 'ICPC', phase: 'FINISHED', durationSeconds: 8100, startTimeSeconds: 1717400000 },
];

export function createFixtureFetch(anchorUnixSeconds: number = Math.floor(Date.now() / 1000)): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = url.pathname.split('/').pop() ?? '';

    const ok = (result: unknown) =>
      new Response(JSON.stringify({ status: 'OK', result }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    const fail = (comment: string, status = 400) =>
      new Response(JSON.stringify({ status: 'FAILED', comment }), {
        status,
        headers: { 'content-type': 'application/json' },
      });

    if (method === 'user.info') {
      const handles = (url.searchParams.get('handles') ?? '').split(';').filter(Boolean);
      const found: CfApiUser[] = [];
      for (const h of handles) {
        const u = FIXTURE_USERS[h.toLowerCase()];
        if (!u) return fail(`handles: User with handle ${h} not found`, 400);
        found.push(u);
      }
      return ok(found);
    }

    if (method === 'user.rating') {
      const h = (url.searchParams.get('handle') ?? '').toLowerCase();
      if (!FIXTURE_USERS[h]) return fail(`handle: User with handle ${h} not found`, 400);
      return ok(FIXTURE_RATING_HISTORY[h] ?? []);
    }

    if (method === 'user.status') {
      const h = (url.searchParams.get('handle') ?? '').toLowerCase();
      if (!FIXTURE_USERS[h]) return fail(`handle: User with handle ${h} not found`, 400);
      const from = Number(url.searchParams.get('from') ?? '1');
      const count = Number(url.searchParams.get('count') ?? '500');
      const all = buildFixtureSubmissions(h, anchorUnixSeconds);
      return ok(all.slice(Math.max(0, from - 1), Math.max(0, from - 1) + count));
    }

    if (method === 'problemset.problems') {
      return ok({ problems: FIXTURE_CATALOG_PROBLEMS, problemStatistics: FIXTURE_CATALOG_STATS });
    }

    if (method === 'contest.list') {
      return ok(FIXTURE_CONTESTS);
    }

    if (method === 'contest.ratingChanges') {
      return ok(FIXTURE_RATING_HISTORY.alex_cp);
    }

    if (method === 'contest.standings') {
      const cid = Number(url.searchParams.get('contestId') ?? '1980');
      const contest = FIXTURE_CONTESTS.find((c) => c.id === cid) ?? {
        id: cid,
        name: `Codeforces Contest #${cid}`,
        type: 'CF',
        phase: 'FINISHED',
        durationSeconds: 7200,
        startTimeSeconds: 1717400000,
      };
      const problems = FIXTURE_CATALOG_PROBLEMS.filter((p) => p.contestId === cid);
      const handles = (url.searchParams.get('handles') ?? '').split(';').filter(Boolean);
      const rows = handles
        .map((h) => {
          const hist = (FIXTURE_RATING_HISTORY[h.toLowerCase()] ?? []).find((r) => r.contestId === cid);
          if (!hist) return null;
          return {
            party: { contestId: cid, participantType: 'CONTESTANT', members: [{ handle: h }] },
            rank: hist.rank,
            points: 2,
            penalty: 45,
            problemResults: (problems.length > 0 ? problems : FIXTURE_CATALOG_PROBLEMS.slice(0, 3)).map((_, idx) => ({
              points: idx < 2 ? 1 : 0,
              rejectedAttemptCount: idx === 1 ? 1 : 0,
              type: 'FINAL' as const,
              bestSubmissionTimeSeconds: idx < 2 ? (idx + 1) * 900 : undefined,
            })),
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      return ok({
        contest,
        problems: problems.length > 0 ? problems : FIXTURE_CATALOG_PROBLEMS.slice(0, 4),
        rows,
      });
    }

    if (method === 'contest.status') {
      const cid = Number(url.searchParams.get('contestId') ?? '1980');
      const h = (url.searchParams.get('handle') ?? 'alex_cp').toLowerCase();
      const all = buildFixtureSubmissions(h, anchorUnixSeconds)
        .filter((s) => s.contestId === cid)
        .map((s, idx) => ({
          ...s,
          relativeTimeSeconds: s.author.participantType === 'PRACTICE' ? 2147483647 : (idx + 1) * 780,
          passedTestCount: s.verdict === 'OK' ? 24 : 5,
          timeConsumedMillis: 46,
          memoryConsumedBytes: 6_200_000,
        }));
      return ok(all);
    }

    return fail(`Unknown method ${method}`, 404);
  }) as typeof fetch;
}
