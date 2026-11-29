import { Router, type CookieOptions, type Request, type Response } from 'express';
import { getSessionCookie, SESSION_COOKIE_NAME } from '../middleware/requireAuth.js';
import type { AuthService } from '../services/authService.js';

export interface AuthRouteOptions {
  sessionTtlMs?: number;
  secureCookie?: boolean;
}

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function buildCookieOptions(maxAgeMs: number, secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
    secure,
  };
}

export function createAuthRoutes(authService: AuthService, options: AuthRouteOptions = {}) {
  const router = Router();
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const secureCookie = options.secureCookie ?? process.env.NODE_ENV === 'production';

  const USERNAME_MAX = 40;
  const PASSWORD_MIN = 8;
  const PASSWORD_MAX = 200;

  function isUniqueConstraint(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const code = 'code' in err ? String(err.code) : '';
    return code === 'SQLITE_CONSTRAINT';
  }

  async function startSession(res: Response, user: { id: number; username: string }, status: number): Promise<void> {
    const session = await authService.createSession(user.id);
    res.cookie(SESSION_COOKIE_NAME, session.token, buildCookieOptions(sessionTtlMs, secureCookie));
    res.status(status).json({
      user: {
        id: user.id,
        username: user.username,
        expiresAt: session.expiresAt,
      },
    });
  }

  router.get('/setup', async (_req: Request, res: Response) => {
    try {
      const needsSetup = (await authService.countUsers()) === 0;
      res.json({ needsSetup });
    } catch (err) {
      res.status(500).json({ error: 'Failed to check setup' });
    }
  });

  router.post('/setup', async (req: Request, res: Response) => {
    const { username, password } = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
    };

    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Username and password are required' });
      return;
    }

    const name = username.trim();
    if (!name || name.length > USERNAME_MAX) {
      res.status(400).json({ error: `Username must be 1-${USERNAME_MAX} characters.` });
      return;
    }
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      res.status(400).json({ error: `Password must be ${PASSWORD_MIN}-${PASSWORD_MAX} characters.` });
      return;
    }

    try {
      const user = await authService.createFirstUser(name, password);
      if (!user) {
        res.status(409).json({ error: 'An account already exists. Sign in instead.' });
        return;
      }
      await startSession(res, user, 201);
    } catch (err) {
      if (isUniqueConstraint(err)) {
        res.status(409).json({ error: 'An account already exists. Sign in instead.' });
        return;
      }
      res.status(500).json({ error: 'Failed to create account' });
    }
  });

  router.post('/login', async (req: Request, res: Response) => {
    const { username, password } = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
    };

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      res.status(400).json({ error: 'Username and password are required' });
      return;
    }

    try {
      const user = await authService.verifyCredentials(username, password);
      if (!user) {
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }

      await startSession(res, user, 200);
    } catch (err) {
      res.status(500).json({ error: 'Failed to log in' });
    }
  });

  router.post('/logout', async (req: Request, res: Response) => {
    try {
      const rawToken = getSessionCookie(req);
      await authService.revokeSession(rawToken);
      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: secureCookie,
      });
      res.status(200).json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to log out' });
    }
  });

  router.get('/me', async (req: Request, res: Response) => {
    try {
      const rawToken = getSessionCookie(req);
      const session = await authService.validateSession(rawToken);

      if (!session) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      res.status(200).json({
        user: {
          id: session.userId,
          username: session.username,
          expiresAt: session.expiresAt,
        },
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch current user' });
    }
  });

  return router;
}
