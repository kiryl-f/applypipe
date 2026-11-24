import { Router, Request, Response } from 'express';
import { JobInput, JobService } from '../services/jobService';
import { QueueService } from '../services/queueService';

export function createJobRoutes(queueService: QueueService, jobService: JobService): Router {
  const router = Router();

  router.post('/enqueue', async (req: Request, res: Response) => {
    try {
      const { title, company, url, description } = req.body as Partial<JobInput>;

      const trimmedTitle = title?.trim() ?? '';
      const trimmedUrl = url?.trim() ?? '';
      if (!trimmedTitle || !trimmedUrl) {
        return res.status(400).json({
          error: 'Both "title" and "url" are required.',
        });
      }

      const existing = await jobService.findByUrl(trimmedUrl);
      if (existing) {
        return res.status(409).json({
          error: 'A job with this URL is already in your list.',
        });
      }

      const alreadyQueued = await queueService.hasActiveUrl(trimmedUrl);
      if (alreadyQueued) {
        return res.status(409).json({
          error: 'This URL is already waiting in the queue.',
        });
      }

      const { queueId } = await queueService.enqueue({
        title: trimmedTitle,
        company: company?.trim() || 'Unknown',
        url: trimmedUrl,
        description: description?.trim() || '',
      });

      return res.status(202).json({
        queued: true,
        queueId,
        message: 'Job accepted into queue for asynchronous cover letter generation.',
      });
    } catch (err) {
      console.error(`Failed to enqueue job (userId=${req.auth?.userId}):`, err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/', async (req: Request, res: Response) => {
    try {
      const jobs = await jobService.getAllJobs();
      return res.json({ count: jobs.length, jobs });
    } catch (err) {
      console.error(`Failed to fetch jobs (userId=${req.auth?.userId}):`, err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.patch('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const { coverLetter } = req.body ?? {};

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid job ID' });
    }
    if (typeof coverLetter !== 'string') {
      return res.status(400).json({ error: 'coverLetter must be a string' });
    }

    try {
      const updated = await jobService.updateCoverLetter(id, coverLetter);
      if (!updated) return res.status(404).json({ error: 'Job not found' });
      res.json({ ok: true, id, coverLetter });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update cover letter' });
    }
  });

  router.get('/queue', async (_req, res) => {
    try {
      const summary = await queueService.getQueueSummary();
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch queue status' });
    }
  });

  return router;
}
