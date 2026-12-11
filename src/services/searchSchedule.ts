import { logger } from '../utils/logger';
import { ProfileService, ScheduledSearch } from './profileService';
import { QueueService } from './queueService';

const INTERVAL_MS: Record<ScheduledSearch['cadence'], number> = {
  '30m': 30 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
};

function parseSqliteUtc(value: string): number {
  const trimmed = value.trim();
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed) ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  return new Date(withZone).getTime();
}

export function createSearchScheduler(
  queueService: Pick<QueueService, 'hasPendingTask' | 'latestTaskCreatedAt' | 'enqueue'>,
  profileService: Pick<ProfileService, 'listScheduledSearches'>
) {
  return {
    async enqueueDue(now = Date.now()): Promise<void> {
      for (const { userId, cadence } of await profileService.listScheduledSearches()) {
        if (await queueService.hasPendingTask(userId, 'search')) continue;
        const lastAt = await queueService.latestTaskCreatedAt(userId, 'search');
        if (lastAt) {
          const parsed = parseSqliteUtc(lastAt);
          if (Number.isNaN(parsed) || now - parsed < INTERVAL_MS[cadence]) continue;
        }
        await queueService.enqueue({ type: 'search', userId }, userId);
        logger.info(`Scheduled ${cadence} search for user ${userId}`);
      }
    },
  };
}
