import { Router, Request, Response } from 'express';
import { sessionUserId } from '../middleware/requireAuth';
import { ProfileService, ProfileValidationError } from '../services/profileService';

export function createProfileRoutes(profileService: ProfileService): Router {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);
    try {
      const profile = await profileService.getProfile(userId);
      res.json({ profile });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load search settings' });
    }
  });

  router.put('/', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);
    try {
      const profile = await profileService.saveProfile(userId, req.body ?? {});
      res.json({ profile });
    } catch (err) {
      if (err instanceof ProfileValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to save search settings' });
    }
  });

  return router;
}
