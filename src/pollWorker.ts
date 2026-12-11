import { config, warnIfUnusedSerperKey } from './config';
import { all } from './db/query';
import { setupDatabase } from './db/database';
import { createQueueService } from './services/queueService';
import { createJobService } from './services/jobService';
import { createProfileService } from './services/profileService';
import { createAIService } from './services/aiService';
import { createSearchService } from './services/searchService';
import { createSearchScheduler } from './services/searchSchedule';
import { createFitService } from './services/fitService';
import { createFitScheduler } from './services/fitSchedule';
import { createEmbedSweep } from './embeddings/embedSweep';
import { createLinkedinDescriptionSweep } from './services/linkedinDescriptionSweep';
import { createEmbeddingProvider, isLocalProvider } from './embeddings/provider';
import { createEmbeddingService } from './services/embeddingService';
import { handleFitCheck } from './services/handleFitCheck';
import { handleProfileSuggest } from './services/handleProfileSuggest';
import { logger } from './utils/logger';

const WORKER_ID = `worker_${Math.random().toString(36).substring(2, 7)}`;
const POLL_INTERVAL_MS = 3000;
const DUPLICATE_URL_MESSAGE = 'A job with this URL is already in your list.';

function isDuplicateUrlError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String(err.code) : '';
  const message = 'message' in err ? String(err.message) : '';
  return code === 'SQLITE_CONSTRAINT' && message.includes('jobs.url');
}

const db = setupDatabase(config.dbPath);
const queueService = createQueueService(db);
const jobService = createJobService(db);
const profileService = createProfileService(db);
const aiService = createAIService(config);
const searchService = createSearchService(db, config);
const searchScheduler = createSearchScheduler(queueService, profileService);
const fitService = createFitService(db);
const fitScheduler = createFitScheduler(queueService, profileService, fitService, {
  aiAvailable: Boolean(config.openRouter.apiKey),
  dailyCap: config.fitDailyCap,
});
const aiAvailable = Boolean(config.openRouter.apiKey);
const embeddingProvider = createEmbeddingProvider(config);
const embeddingService = createEmbeddingService(db, embeddingProvider, {
  model: config.embed.model,
  dailyCap: config.embed.dailyCap,
});
const embedSweep = createEmbedSweep({
  enabled: config.embed.sweep && embeddingProvider !== null,
  prepare: embeddingProvider && isLocalProvider(embeddingProvider) ? () => embeddingProvider.prepare() : undefined,
  profileService,
  embeddingService,
});

const linkedinDescriptions = createLinkedinDescriptionSweep({ enabled: config.linkedin.enabled, jobs: jobService });

let isRunning = true;

async function soleUserId(): Promise<number | null> {
  const rows = await all<{ id: number }>(db, `SELECT id FROM users`);
  return rows.length === 1 ? rows[0].id : null;
}

async function handleSearch(queueId: number, userId: number): Promise<void> {
  try {
    const result = await searchService.runForUser(userId, {
      onProgress: (progress) => queueService.recordProgress(queueId, progress),
    });
    await queueService.completeJob(queueId, result);
    logger.info(`[${WORKER_ID}] Search ${queueId} saved ${result.summaries.reduce((sum, item) => sum + item.added, 0)} roles`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[${WORKER_ID}] Search ${queueId} failed: ${message}`);
    await queueService.failJob(queueId, message, 1);
  }
}

async function handleCoverLetter(queueId: number, userId: number, jobId: number): Promise<void> {
  const job = await jobService.getById(jobId, userId);
  if (!job) {
    await queueService.failJob(queueId, 'Job not found', 1);
    return;
  }

  const profile = await profileService.getProfile(userId);
  if (!profile.resume.trim()) {
    await queueService.failJob(queueId, 'Add a resume in search settings before writing a cover letter.', 1);
    return;
  }
  if (!config.openRouter.apiKey) {
    await queueService.failJob(queueId, 'Add OPENROUTER_API_KEY to write cover letters.', 1);
    return;
  }

  try {
    const coverLetter = await aiService.generateCoverLetter(
      profile.resume,
      job.description?.trim() || job.title
    );
    const updated = await jobService.updateCoverLetter(jobId, userId, coverLetter);
    if (!updated) {
      await queueService.failJob(queueId, 'Job not found', 1);
      return;
    }
    await queueService.completeJob(queueId);
    logger.info(`[${WORKER_ID}] Wrote cover letter for job ${jobId}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[${WORKER_ID}] Cover letter for job ${jobId} failed: ${message}`);
    await queueService.failJob(queueId, message);
  }
}

async function handleLegacy(queueId: number, payload: Record<string, unknown>): Promise<void> {
  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const url = typeof payload.url === 'string' ? payload.url.trim() : '';
  if (!title || !url) {
    await queueService.failJob(queueId, 'Queued job is missing a title or URL', 1);
    return;
  }

  const explicitUserId = typeof payload.userId === 'number' ? payload.userId : null;
  const userId = explicitUserId ?? (await soleUserId());

  try {
    const existing = await jobService.findByUrl(url);
    if (existing) {
      await queueService.failJob(queueId, DUPLICATE_URL_MESSAGE, 1);
      return;
    }
    await jobService.saveJob({
      title,
      company: typeof payload.company === 'string' && payload.company.trim() ? payload.company.trim() : 'Unknown',
      url,
      description: typeof payload.description === 'string' ? payload.description : '',
      source: 'manual',
      status: 'new',
      user_id: userId,
    });
    await queueService.completeJob(queueId);
    logger.info(`[${WORKER_ID}] Saved legacy queue item #${queueId} without writing a letter`);
  } catch (err) {
    const duplicate = isDuplicateUrlError(err);
    const message = duplicate ? DUPLICATE_URL_MESSAGE : err instanceof Error ? err.message : String(err);
    logger.error(`[${WORKER_ID}] Failed legacy queue item #${queueId}: ${message}`);
    await queueService.failJob(queueId, message, duplicate ? 1 : undefined);
  }
}

async function pollQueue(): Promise<void> {
  logger.info(`[${WORKER_ID}] Worker started and polling for jobs...`);

  while (isRunning) {
    try {
      await searchScheduler.enqueueDue();
      await fitScheduler.enqueueDue();
      await embedSweep.run();
      await linkedinDescriptions.run();
      const item = await queueService.leaseNextJob(WORKER_ID);
      if (!item) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        continue;
      }

      logger.info(`[${WORKER_ID}] Processing queue item #${item.id}`);
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(item.job_data) as Record<string, unknown>;
      } catch {
        await queueService.failJob(item.id, 'Queue item was not valid JSON', 1);
        continue;
      }

      if (payload.type === 'search' && typeof payload.userId === 'number') {
        await handleSearch(item.id, payload.userId);
        continue;
      }
      if (
        payload.type === 'cover_letter' &&
        typeof payload.userId === 'number' &&
        typeof payload.jobId === 'number'
      ) {
        await handleCoverLetter(item.id, payload.userId, payload.jobId);
        continue;
      }
      if (payload.type === 'fit_check') {
        if (typeof payload.userId !== 'number' || typeof payload.jobId !== 'number') {
          await queueService.failJob(item.id, 'Fit check is missing a user or role', 1);
          continue;
        }
        await handleFitCheck({
          queueId: item.id,
          userId: payload.userId,
          jobId: payload.jobId,
          aiAvailable,
          queueService,
          profileService,
          fitService,
          aiService,
          onAccountError: () => fitScheduler.pause(),
        });
        continue;
      }
      if (payload.type === 'profile_suggest') {
        if (typeof payload.userId !== 'number') {
          await queueService.failJob(item.id, 'CV suggestion is missing a user', 1);
          continue;
        }
        await handleProfileSuggest({
          queueId: item.id,
          userId: payload.userId,
          aiAvailable,
          queueService,
          profileService,
          aiService,
        });
        continue;
      }

      await handleLegacy(item.id, payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(`[${WORKER_ID}] Worker loop error: ${message}`);
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }
}

process.on('SIGINT', () => {
  logger.info(`[${WORKER_ID}] Shutting down worker gracefully...`);
  isRunning = false;
  setTimeout(() => process.exit(0), 1000);
});

warnIfUnusedSerperKey();
void pollQueue();
