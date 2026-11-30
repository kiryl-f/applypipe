import { logger } from '../utils/logger';
import { AIService } from './aiService';
import { ProfileService } from './profileService';
import { QueueService } from './queueService';

export async function handleProfileSuggest(input: {
  queueId: number;
  userId: number;
  aiAvailable: boolean;
  queueService: QueueService;
  profileService: ProfileService;
  aiService: AIService;
}): Promise<void> {
  const { queueId, userId, queueService, profileService, aiService } = input;
  const profile = await profileService.getProfile(userId);
  if (!profile.resume.trim() || !input.aiAvailable) {
    await queueService.completeJob(queueId);
    return;
  }

  try {
    const suggestions = await aiService.suggestFromResume(profile.resume);
    await profileService.saveSuggestions(userId, suggestions);
    const fresh = await profileService.getProfile(userId);
    if (fresh.titleTerms.length === 0 && fresh.skills.length === 0) {
      await profileService.saveProfile(userId, {
        titleTerms: suggestions.titleTerms,
        skills: suggestions.skills,
      });
    }
    await queueService.completeJob(queueId);
    logger.info(`Saved CV suggestions for user ${userId}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`CV suggestions for user ${userId} failed: ${message}`);
    await queueService.failJob(queueId, message);
  }
}
