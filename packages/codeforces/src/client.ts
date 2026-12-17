import { AppError } from '@anodos/shared';
import { ConservativeRateLimiter, type ExternalRateGate } from './rate-limiter.js';
import type {
  CfApiContest,
  CfApiEnvelope,
  CfApiProblem,
  CfApiProblemStatistics,
  CfApiRatingChange,
  CfApiStandingsResult,
  CfApiSubmission,
  CfApiUser,
} from './types.js';

export interface CodeforcesClientOptions {
  baseUrl?: string;
  minIntervalMs?: number;
  maxRetries?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  externalGate?: ExternalRateGate;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class CodeforcesClient {
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly limiter: ConservativeRateLimiter;

  constructor(options: CodeforcesClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://codeforces.com/api').replace(/\/+$/, '');
    this.maxRetries = options.maxRetries ?? 3;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.limiter = new ConservativeRateLimiter({
      minIntervalMs: options.minIntervalMs ?? 2100,
      sleepFn: this.sleepFn,
      nowFn: options.nowFn,
      externalGate: options.externalGate,
    });
  }

  private async request<T>(
    method: string,
    params: Record<string, string | number | boolean | undefined>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      throw new AppError('CF_API_UNAVAILABLE', 'Codeforces request was cancelled.', 503);
    }

    const searchParams = new URLSearchParams();
    const sortedKeys = Object.keys(params).sort();
    for (const key of sortedKeys) {
      const value = params[key];
      if (value !== undefined && value !== '') {
        searchParams.set(key, String(value));
      }
    }
    const qs = searchParams.toString();
    const dedupeKey = `${method}?${qs}`;
    const url = qs ? `${this.baseUrl}/${method}?${qs}` : `${this.baseUrl}/${method}`;
    const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

    return this.limiter.schedule(dedupeKey, async () => {
      let lastErr: unknown;

      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        if (signal?.aborted) {
          throw new AppError('CF_API_UNAVAILABLE', 'Codeforces request was cancelled.', 503);
        }
        try {
          const controller = new AbortController();
          const onExternalAbort = () => controller.abort();
          signal?.addEventListener('abort', onExternalAbort, { once: true });
          const timer = setTimeout(() => controller.abort(), this.timeoutMs);
          let res: Response;
          try {
            const headers: Record<string, string> = {
              Accept: 'application/json',
            };
            if (!isBrowser) {
              headers['User-Agent'] = 'ANODOS-Platform/2.0 (+https://codeforces.com/apiHelp)';
            }
            res = await this.fetchFn(url, {
              method: 'GET',
              headers,
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onExternalAbort);
          }

          if (res.status === 403) {
            throw new AppError(
              'CF_API_UNAVAILABLE',
              'Codeforces API blocked direct request (HTTP 403 / WAF challenge).',
              503,
            );
          }

          if (res.status === 429 || res.status === 503 || res.status === 502 || res.status === 504) {
            if (attempt < this.maxRetries && !signal?.aborted) {
              const backoffMs = Math.min(8000, 1500 * Math.pow(2, attempt));
              const retry = res.headers?.get?.('retry-after');
              const wait = retry ? (/^\d+$/.test(retry) ? Number(retry)*1000 : Date.parse(retry)-Date.now()) : 0;
              if (wait > 60000) throw new AppError('CF_RATE_LIMITED','Codeforces is busy. Please retry later.',503);
              await this.sleepFn(Math.max(backoffMs,wait || 0));
              continue;
            }
            throw new AppError(
              res.status === 429 ? 'CF_RATE_LIMITED' : 'CF_API_UNAVAILABLE',
              `Codeforces API returned HTTP ${res.status}`,
              503,
            );
          }

          const contentType = res.headers?.get?.('content-type') ?? '';
          if (contentType.toLowerCase().includes('text/html')) {
            throw new AppError(
              'CF_API_UNAVAILABLE',
              `Codeforces returned HTML challenge response (${contentType})`,
              503,
            );
          }

          const payload = (await res.json()) as CfApiEnvelope<T>;
          if (payload.status === 'OK' && payload.result !== undefined) {
            return payload.result;
          }

          const comment = payload.comment ?? 'Codeforces API returned FAILED status';
          const lower = comment.toLowerCase();

          if (lower.includes('call limit exceeded')) {
            if (attempt < this.maxRetries && !signal?.aborted) {
              const backoffMs = Math.min(10_000, 2200 * Math.pow(2, attempt));
              await this.sleepFn(backoffMs);
              continue;
            }
            throw new AppError('CF_RATE_LIMITED', 'Codeforces API rate limit exceeded. Please try again shortly.', 503);
          }

          if (lower.includes('not found') || lower.includes('handles: user with handle')) {
            throw new AppError('CF_HANDLE_NOT_FOUND', `Codeforces handle not found: ${comment}`, 404);
          }

          throw new AppError('CF_API_UNAVAILABLE', `Codeforces API error: ${comment}`, 502);
        } catch (err) {
          lastErr = err;
          if (signal?.aborted) {
            throw new AppError('CF_API_UNAVAILABLE', 'Codeforces request was cancelled.', 503);
          }
          if (err instanceof AppError && (err.code === 'CF_HANDLE_NOT_FOUND' || err.status === 404)) {
            throw err;
          }
          if (attempt < this.maxRetries) {
            const backoffMs = Math.min(8000, 1500 * Math.pow(2, attempt));
            await this.sleepFn(backoffMs);
            continue;
          }
        }
      }

      if (lastErr instanceof AppError) {
        throw lastErr;
      }
      throw new AppError(
        'CF_API_UNAVAILABLE',
        `Unable to reach Codeforces API: ${lastErr instanceof Error ? lastErr.message : 'network error'}`,
        503,
      );
    });
  }

  public async getUserInfo(handles: string[], signal?: AbortSignal): Promise<CfApiUser[]> {
    const cleaned = handles.map((h) => h.trim()).filter(Boolean);
    if (cleaned.length === 0) return [];
    return this.request<CfApiUser[]>(
      'user.info',
      {
        handles: cleaned.join(';'),
        checkHistoricHandles: true,
      },
      signal,
    );
  }

  public async getUserRating(handle: string, signal?: AbortSignal): Promise<CfApiRatingChange[]> {
    return this.request<CfApiRatingChange[]>(
      'user.rating',
      {
        handle: handle.trim(),
      },
      signal,
    );
  }

  public async getUserStatus(
    handle: string,
    opts: { from?: number; count?: number; signal?: AbortSignal } = {},
  ): Promise<CfApiSubmission[]> {
    return this.request<CfApiSubmission[]>(
      'user.status',
      {
        handle: handle.trim(),
        from: opts.from ?? 1,
        count: opts.count ?? 500,
      },
      opts.signal,
    );
  }

  public async getProblemsetProblems(tags?: string[], signal?: AbortSignal): Promise<{
    problems: CfApiProblem[];
    problemStatistics: CfApiProblemStatistics[];
  }> {
    return this.request<{ problems: CfApiProblem[]; problemStatistics: CfApiProblemStatistics[] }>(
      'problemset.problems',
      tags && tags.length > 0 ? { tags: tags.join(';') } : {},
      signal,
    );
  }

  public async getContestList(gym: boolean = false, signal?: AbortSignal): Promise<CfApiContest[]> {
    return this.request<CfApiContest[]>('contest.list', { gym }, signal);
  }

  public async getContestRatingChanges(contestId: number, signal?: AbortSignal): Promise<CfApiRatingChange[]> {
    return this.request<CfApiRatingChange[]>('contest.ratingChanges', { contestId }, signal);
  }

  public async getContestStatus(
    contestId: number,
    opts: { handle?: string; from?: number; count?: number; signal?: AbortSignal } = {},
  ): Promise<CfApiSubmission[]> {
    return this.request<CfApiSubmission[]>(
      'contest.status',
      {
        contestId,
        handle: opts.handle?.trim() || undefined,
        from: opts.from,
        count: opts.count,
      },
      opts.signal,
    );
  }

  public async getContestStandings(
    contestId: number,
    opts: {
      handles?: string[];
      from?: number;
      count?: number;
      showUnofficial?: boolean;
      participantTypes?: string[];
      signal?: AbortSignal;
    } = {},
  ): Promise<CfApiStandingsResult> {
    return this.request<CfApiStandingsResult>(
      'contest.standings',
      {
        contestId,
        from: opts.from,
        count: opts.count,
        showUnofficial: opts.showUnofficial,
        handles: opts.handles && opts.handles.length > 0 ? opts.handles.join(';') : undefined,
        participantTypes:
          opts.participantTypes && opts.participantTypes.length > 0 ? opts.participantTypes.join(',') : undefined,
      },
      opts.signal,
    );
  }
}
