import { Router, Request, Response } from 'express';
import { JobInput, JobService } from '../services/jobService';

export interface QueueService {
  enqueue(payload: JobInput): Promise<{ queueId: number }>;
}

export function createJobRoutes(queueService: QueueService, jobService: JobService): Router {
  const router = Router();

  router.post('/jobs/enqueue', async (req: Request, res: Response) => {
    try {
      const { title, company, url, description } = req.body as Partial<JobInput>;

      if (!title || !url) {
        return res.status(400).json({
          error: 'Both "title" and "url" are required.',
        });
      }

      const { queueId } = await queueService.enqueue({
        title: title.trim(),
        company: company?.trim() || 'Unknown',
        url: url.trim(),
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

  router.get('/jobs', async (req: Request, res: Response) => {
    try {
      const jobs = await jobService.getAllJobs();
      return res.json({ count: jobs.length, jobs });
    } catch (err) {
      console.error(`Failed to fetch jobs (userId=${req.auth?.userId}):`, err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
