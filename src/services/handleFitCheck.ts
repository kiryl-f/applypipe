import { logger } from '../utils/logger';
import { AIService, isOpenRouterAccountError } from './aiService';
import { fitInputHash, FitService, isFitDue } from './fitService';
import { ProfileService } from './profileService';
import { QueueService } from './queueService';

export async function handleFitCheck(input: {
  queueId: number;
  userId: number;
  jobId: number;
  aiAvailable: boolean;
  queueService: QueueService;
  profileService: ProfileService;
  fitService: FitService;
  aiService: AIService;
  onAccountError?: () => void;
}): Promise<void> {
  const { queueId, userId, jobId, queueService, profileService, fitService, aiService } = input;

  const profile = await profileService.getProfile(userId);
  const target = await fitService.getTarget(jobId, userId);
  if (!target || !profile.resume.trim() || !input.aiAvailable || !isFitDue(target, profile.resume)) {
    await queueService.completeJob(queueId);
    return;
  }

  const hash = fitInputHash(profile.resume, target.title, target.description);
  try {
    const result = await aiService.checkFit(profile.resume, {
      title: target.title,
      company: target.company,
      location: target.location,
      description: target.description,
    });

    const freshProfile = await profileService.getProfile(userId);
    const fresh = await fitService.getTarget(jobId, userId);
    if (!fresh) {
      await queueService.completeJob(queueId);
      return;
    }
    const freshHash = fitInputHash(freshProfile.resume, fresh.title, fresh.description);
    if (freshHash !== hash) {
      await queueService.completeJob(queueId);
      return;
    }

    await fitService.saveResult(jobId, userId, hash, result);
    await queueService.completeJob(queueId);
    logger.info(`Fit check for job ${jobId} is level ${result.level}`);
  } catch (err) {
    if (isOpenRouterAccountError(err)) {
      logger.error(`Fit check for job ${jobId} paused: OpenRouter rejected the key`);
      await fitService.markAccountError(userId, jobId);
      await queueService.dropPendingFitChecks(userId);
      await queueService.failJob(queueId, 'OpenRouter account error', 1);
      input.onAccountError?.();
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`Fit check for job ${jobId} failed: ${message}`);
    const { final } = await queueService.failJob(queueId, 'Fit check failed');
    if (final) await fitService.saveFailure(jobId, userId, hash, message);
  }
}
