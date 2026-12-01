import { logger } from '../utils/logger';
import { FitService } from './fitService';
import { ProfileService } from './profileService';
import { QueueService } from './queueService';

const PASS_LIMIT = 20;

export interface FitScheduler {
  enqueueDue(): Promise<void>;
  pause(): void;
}

export function createFitScheduler(
  queueService: QueueService,
  profileService: ProfileService,
  fitService: FitService,
  options: { aiAvailable: boolean; dailyCap: number }
): FitScheduler {
  let accountPaused = false;

  return {
    pause(): void {
      accountPaused = true;
    },

    async enqueueDue(): Promise<void> {
      if (!options.aiAvailable || accountPaused) return;

      const userIds = await profileService.listUsersWithResume();
      for (const userId of userIds) {
        const profile = await profileService.getProfile(userId);
        if (!profile.resume.trim()) continue;

        let room = options.dailyCap - (await fitService.countRecentChecks(userId));
        if (room <= 0) continue;

        const due = await fitService.listDue(userId, profile.resume);
        let queued = 0;
        for (const jobId of due) {
          if (accountPaused) return;
          if (room <= 0 || queued >= PASS_LIMIT) break;
          if (await queueService.hasPendingTask(userId, 'fit_check', jobId)) continue;
          await queueService.enqueue({ type: 'fit_check', userId, jobId }, userId);
          room -= 1;
          queued += 1;
        }
        if (queued > 0) logger.info(`Scheduled ${queued} fit checks for user ${userId}`);
      }
    },
  };
}
