import { Router, Request, Response } from 'express';
import { sessionUserId } from '../middleware/requireAuth';
import { QueueService } from '../services/queueService';

export function createSearchRoutes(queueService: QueueService): Router {
  const router = Router();

  router.post('/run', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);

    try {
      if (await queueService.hasPendingTask(userId, 'search')) {
        res.status(409).json({ error: 'A search is already running.' });
        return;
      }
      const { queueId } = await queueService.enqueue({ type: 'search', userId }, userId);
      res.status(202).json({
        queued: true,
        queueId,
        message: 'Search queued. Matching roles will appear in your list.',
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to start search' });
    }
  });

  return router;
}
