import type { ExecutionContext, ScheduledController } from '@cloudflare/workers-types';
import { createApp } from './app.js';
import type { Env } from './env.js';
import { logger } from './lib/logger.js';
import { syncContestsDirectory, syncProblemCatalog } from './services/cf-sync.js';
import { finalizeExpiredChallengesCron } from './routes/arena.js';

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (env.RELEASE_SITE_ONLY === 'true') return;
    logger.info('cron_trigger_invoked', {
      cron: controller.cron,
      scheduledTime: new Date(controller.scheduledTime).toISOString(),
    });

    if (controller.cron === '*/5 * * * *') {
      ctx.waitUntil(
        finalizeExpiredChallengesCron(env.DB, env).catch((err) => {
          logger.error('cron_arena_verify_failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        }),
      );
    }

    if (controller.cron === '0 */6 * * *') {
      ctx.waitUntil(
        (async () => {
          try {
            await syncProblemCatalog(env.DB, env);
            await syncContestsDirectory(env.DB, env);
          } catch (err) {
            logger.error('cron_catalog_sync_failed', {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })(),
      );
    }
  },
};
