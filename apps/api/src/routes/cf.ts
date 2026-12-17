import { Hono } from 'hono';
import { AppError, buildCodeforcesProblemUrl, getRankByOfficialName } from '@anodos/shared';
import { cfHandleSchema } from '@anodos/validation';
import type { CodeforcesClient } from '@anodos/codeforces';
import type { Env } from '../env.js';
import type { AppVariables } from '../app.js';
import {
  queryProblemCatalog,
  syncCodeforcesHandle,
  syncContestsDirectory,
  syncProblemCatalog,
} from '../services/cf-sync.js';

export function createCfRoutes(getCfClient?: (env: Env) => CodeforcesClient) {
  const router = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  function validateHandle(raw: string): string {
    const parsed = cfHandleSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid Codeforces handle', 400);
    }
    return parsed.data;
  }

  // Public Guest-Accessible Codeforces Profile Lookup
  router.get('/profile/:handle', async (c) => {
    const handle = validateHandle(c.req.param('handle'));
    const force = c.req.query('refresh') === 'true';
    const result = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      force,
      cfClient: getCfClient?.(c.env),
    });

    const rankInfo = getRankByOfficialName(result.profile.rank, result.profile.rating);
    const lastRating = result.ratingHistory[result.ratingHistory.length - 1];

    return c.json({
      profile: result.profile,
      rankInfo,
      summary: {
        uniqueSolvedCount: result.solvedProblems.length,
        totalSubmissions: result.submissions.length,
        contestsParticipated: result.ratingHistory.length,
        recentRatingChange: lastRating ? lastRating.newRating - lastRating.oldRating : null,
      },
      freshness: result.freshness,
    });
  });

  // Explicit Sync Refresh Endpoint
  router.post('/profile/:handle/sync', async (c) => {
    const handle = validateHandle(c.req.param('handle'));
    const result = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      force: true,
      cfClient: getCfClient?.(c.env),
    });
    return c.json({
      profile: result.profile,
      uniqueSolvedCount: result.solvedProblems.length,
      totalSubmissions: result.submissions.length,
      contestsParticipated: result.ratingHistory.length,
      freshness: result.freshness,
    });
  });

  // Rating History
  router.get('/profile/:handle/rating', async (c) => {
    const handle = validateHandle(c.req.param('handle'));
    const result = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      cfClient: getCfClient?.(c.env),
    });
    return c.json({
      handle: result.profile.handle,
      currentRating: result.profile.rating,
      maxRating: result.profile.maxRating,
      history: result.ratingHistory,
      freshness: result.freshness,
    });
  });

  // Paginated Submissions
  router.get('/profile/:handle/submissions', async (c) => {
    const handle = validateHandle(c.req.param('handle'));
    const verdict = c.req.query('verdict');
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? '30')));
    const offset = Math.max(0, Number(c.req.query('offset') ?? '0'));

    const result = await syncCodeforcesHandle(c.env.DB, c.env, handle, {
      cfClient: getCfClient?.(c.env),
    });
    const filtered = verdict
      ? result.submissions.filter((s) => s.verdict === verdict.toUpperCase())
      : result.submissions;

    return c.json({
      handle: result.profile.handle,
      total: filtered.length,
      items: filtered.slice(offset, offset + limit).map((s) => ({
        ...s,
        url: buildCodeforcesProblemUrl({ contestId: s.contestId, index: s.problemIndex }),
      })),
      freshness: result.freshness,
    });
  });

  // Searchable Problemset Catalog
  router.get('/catalog', async (c) => {
    const existingCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM cf_problem_catalog').first<{ c: number }>();
    if ((existingCount?.c ?? 0) === 0 || c.req.query('sync') === 'true') {
      try {
        await syncProblemCatalog(c.env.DB, c.env, {
          force: c.req.query('sync') === 'true',
          cfClient: getCfClient?.(c.env),
        });
      } catch {
        // Serve whatever is cached if upstream fails
      }
    }

    const q = c.req.query('q');
    const tag = c.req.query('tag');
    const minRating = c.req.query('minRating') ? Number(c.req.query('minRating')) : undefined;
    const maxRating = c.req.query('maxRating') ? Number(c.req.query('maxRating')) : undefined;
    const limit = c.req.query('limit') ? Number(c.req.query('limit')) : 30;
    const offset = c.req.query('offset') ? Number(c.req.query('offset')) : 0;

    const { items, total } = await queryProblemCatalog(c.env.DB, {
      q,
      tag,
      minRating: Number.isFinite(minRating) ? minRating : undefined,
      maxRating: Number.isFinite(maxRating) ? maxRating : undefined,
      limit: Number.isFinite(limit) ? limit : 30,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    return c.json({
      total,
      items: items.map((p) => ({
        ...p,
        url: buildCodeforcesProblemUrl({ contestId: p.contestId, index: p.problemIndex }),
      })),
    });
  });

  // Contests List
  router.get('/contests', async (c) => {
    try {
      await syncContestsDirectory(c.env.DB, c.env, { cfClient: getCfClient?.(c.env) });
    } catch {
      // Fallback to cached contests if Codeforces is unreachable
    }
    const phase = c.req.query('phase');
    const query = phase
      ? c.env.DB.prepare(
          'SELECT * FROM cf_contests WHERE phase = ? ORDER BY start_time_seconds DESC LIMIT 50',
        ).bind(phase.toUpperCase())
      : c.env.DB.prepare('SELECT * FROM cf_contests ORDER BY start_time_seconds DESC LIMIT 50');

    const { results } = await query.all<Record<string, unknown>>();
    return c.json({
      items: (results ?? []).map((r) => ({
        contestId: Number(r.contest_id),
        name: String(r.name),
        type: String(r.type),
        phase: String(r.phase),
        durationSeconds: Number(r.duration_seconds),
        startTimeSeconds: typeof r.start_time_seconds === 'number' ? r.start_time_seconds : null,
      })),
    });
  });

  return router;
}
