import type { NextFunction, Request, Response } from 'express';
import type { AuthService, SessionRecord } from '../services/authService.js';

export const SESSION_COOKIE_NAME = 'applypipe_session';

declare global {
  namespace Express {
    interface Request {
      auth?: SessionRecord;
    }
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};

  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;

    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;

    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }

  return cookies;
}

export function getSessionCookie(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME];
}

export function createRequireAuth(authService: AuthService) {
  return async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawToken = getSessionCookie(req);
      const session = await authService.validateSession(rawToken);

      if (!session) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      req.auth = session;
      next();
    } catch (err) {
      next(err);
    }
  };
}
