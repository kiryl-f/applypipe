import express, { Router, Request, Response } from 'express';
import { sessionUserId } from '../middleware/requireAuth';
import { BoardLookupError, BoardLookupService } from '../services/boardLookupService';
import { FitService } from '../services/fitService';
import { ProfileRecord, ProfileService, ProfileValidationError } from '../services/profileService';
import { QueueService } from '../services/queueService';
import { extractResumeText, ResumeExtractError } from '../services/resumeExtract';

const RESUME_UPLOAD_LIMIT = '5mb';

export function createProfileRoutes(
  profileService: ProfileService,
  queueService: QueueService,
  fitService: FitService,
  boardLookup: BoardLookupService,
  options: { aiAvailable: boolean }
): Router {
  const router = Router();

  async function present(userId: number, profile: ProfileRecord) {
    return {
      ...profile,
      aiAvailable: options.aiAvailable,
      fitAccountError: await fitService.hasAccountError(userId),
    };
  }

  async function enqueueSuggest(userId: number, before: string, after: string): Promise<void> {
    if (!options.aiAvailable || !after.trim() || before.trim() === after.trim()) return;
    if (await queueService.hasPendingTask(userId, 'profile_suggest')) return;
    await queueService.enqueue({ type: 'profile_suggest', userId }, userId);
  }

  router.get('/', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);
    try {
      const profile = await profileService.getProfile(userId);
      res.json({ profile: await present(userId, profile) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load search settings' });
    }
  });

  router.post('/boards/lookup', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);
    try {
      const profile = await profileService.getProfile(userId);
      const body = (req.body ?? {}) as { query?: unknown };
      const result = await boardLookup.lookup(userId, body.query, profile.titleTerms);
      res.json(result);
    } catch (err) {
      if (err instanceof BoardLookupError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to look up that company' });
    }
  });

  router.put('/', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);
    try {
      const before = await profileService.getProfile(userId);
      const profile = await profileService.saveProfile(userId, req.body ?? {});
      await enqueueSuggest(userId, before.resume, profile.resume);
      res.json({ profile: await present(userId, profile) });
    } catch (err) {
      if (err instanceof ProfileValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to save search settings' });
    }
  });

  router.post(
    '/resume',
    express.raw({
      limit: RESUME_UPLOAD_LIMIT,
      type: ['application/pdf', 'text/plain'],
    }),
    async (req: Request, res: Response) => {
      const userId = sessionUserId(req);
      const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
      const type = contentType.split(';')[0].trim().toLowerCase();
      if (type !== 'application/pdf' && type !== 'text/plain') {
        res.status(415).json({ error: 'Upload a PDF or a plain text file.' });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'The file is empty.' });
        return;
      }

      try {
        const text = await extractResumeText(type, req.body);
        const before = await profileService.getProfile(userId);
        const profile = await profileService.saveProfile(userId, { resume: text });
        await enqueueSuggest(userId, before.resume, profile.resume);
        res.json({ profile: await present(userId, profile) });
      } catch (err) {
        if (err instanceof ResumeExtractError) {
          res.status(400).json({ error: err.message });
          return;
        }
        if (err instanceof ProfileValidationError) {
          res.status(400).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: 'Failed to read the CV file' });
      }
    }
  );

  return router;
}
