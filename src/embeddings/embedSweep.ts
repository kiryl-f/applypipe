import { logger } from '../utils/logger';
import { ProfileService } from '../services/profileService';
import { EmbeddingAccountError, EmbeddingRateLimitError } from './errors';

const SWEEP_LIMIT = 32;
const IDLE_BACKOFF_MS = 60_000;
const FAILURE_BACKOFF_MS = 5 * 60_000;

export interface EmbedSweep {
  run(): Promise<void>;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createEmbedSweep(deps: {
  enabled: boolean;
  prepare?: () => Promise<void>;
  profileService: Pick<ProfileService, 'listUsersWithResume'>;
  embeddingService: {
    syncResume(userId: number): Promise<void>;
    embedStale(limit: number): Promise<number>;
    listChunkUserIds(): Promise<number[]>;
  };
  now?: () => number;
}): EmbedSweep {
  const now = deps.now ?? (() => Date.now());
  let paused = false;
  let nextRunAt = 0;
  let modelReady = !deps.prepare;
  let preparing: Promise<void> | null = null;

  return {
    async run(): Promise<void> {
      if (!deps.enabled || paused || now() < nextRunAt) return;
      try {
        if (deps.prepare && !modelReady) {
          if (!preparing) {
            // The first local-model download runs in the background. Waiting here would
            // stall queue work for the whole download instead of a single sweep.
            preparing = deps.prepare()
              .then(() => {
                modelReady = true;
              })
              .catch((err: unknown) => {
                preparing = null;
                logger.error(`Embedding model failed to load: ${message(err)}`);
              });
          }
          return;
        }

        const userIds = new Set(await deps.profileService.listUsersWithResume());
        for (const userId of await deps.embeddingService.listChunkUserIds()) userIds.add(userId);
        for (const userId of userIds) await deps.embeddingService.syncResume(userId);
        const started = Date.now();
        const embedded = await deps.embeddingService.embedStale(SWEEP_LIMIT);
        if (embedded > 0) {
          nextRunAt = 0;
          logger.info(`Embedded ${embedded} texts in ${Date.now() - started}ms`);
        } else {
          nextRunAt = now() + IDLE_BACKOFF_MS;
          logger.info('Embedding sweep found nothing to update');
        }
      } catch (err) {
        if (err instanceof EmbeddingAccountError && (err.status === 401 || err.status === 402)) {
          paused = true;
          logger.error(`Embedding sweep paused after OpenRouter returned ${err.status}`);
          return;
        }
        nextRunAt = now() + FAILURE_BACKOFF_MS;
        if (err instanceof EmbeddingRateLimitError) {
          logger.warn('Embedding sweep hit a rate limit; retrying in 5 minutes');
          return;
        }
        logger.error(`Embedding sweep failed: ${message(err)}`);
      }
    },
  };
}
