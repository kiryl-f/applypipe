import { logger } from '../utils/logger';
import { ProfileService } from './profileService';
import { QueueService } from './queueService';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseSqliteUtc(value: string): number {
  const trimmed = value.trim();
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed) ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  return new Date(withZone).getTime();
}

export function createSearchScheduler(queueService: QueueService, profileService: ProfileService) {
  return {
    async enqueueDue(now = Date.now()): Promise<void> {
      const userIds = await profileService.listDailyUserIds();
      for (const userId of userIds) {
        if (await queueService.hasPendingTask(userId, 'search')) continue;
        const lastAt = await queueService.latestTaskCreatedAt(userId, 'search');
        if (lastAt) {
          const parsed = parseSqliteUtc(lastAt);
          if (Number.isNaN(parsed) || now - parsed < DAY_MS) continue;
        }
        await queueService.enqueue({ type: 'search', userId }, userId);
        logger.info(`Scheduled daily search for user ${userId}`);
      }
    },
  };
}
