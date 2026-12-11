import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { config, warnIfUnusedSerperKey } from './config';
import { setupDatabase } from './db/database';
import { createJobService } from './services/jobService';
import { createCvMatchService } from './services/cvMatchService';
import { createJobRoutes } from './routes/jobRoutes';
import { createQueueService } from './services/queueService';
import { createFitService } from './services/fitService';
import { createBoardLookupService } from './services/boardLookupService';
import { createProfileService } from './services/profileService';
import { createProfileRoutes } from './routes/profileRoutes';
import { createSearchRoutes } from './routes/searchRoutes';
import { logger } from './utils/logger';

import { createAuthRoutes } from './routes/authRoutes';
import { createAuthService } from './services/authService';
import { createRequireAuth } from './middleware/requireAuth';

const sessionTtlMs = config.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000;

const app = express();

app.use(helmet());

app.use(express.json({ limit: '256kb' }));

app.use(
  cors({
    origin: config.corsOrigin ?? 'http://localhost:5173',
    credentials: true,
  })
);
const windowMs = 15 * 60 * 1000;
const rateLimitMessage = {
  error: 'Too many requests from this IP, please try again after 15 minutes.',
};
// The job list polls the queue every few seconds, so reads need a much higher ceiling than writes.
const writeLimiter = rateLimit({
  windowMs,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
  skip: (req) => req.method === 'GET' || req.method === 'HEAD',
});
const readLimiter = rateLimit({
  windowMs,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
});
app.use('/api/', writeLimiter);
app.use('/api/', readLimiter);

app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    logger.info(`${req.method} ${req.originalUrl} - Status: ${res.statusCode} - ${duration}ms`, {
      method: req.method,
      url: req.originalUrl,
      status: res.statusCode,
      ip: req.ip,
    });
  });
  next();
});

const db = setupDatabase(config.dbPath);

const queueService = createQueueService(db);
const jobService = createJobService(db);
const cvMatchService = createCvMatchService(db, {
  model: config.embed.model,
  enabled: config.embed.sweep && config.embed.provider !== 'off',
});
const profileService = createProfileService(db);
const boardLookup = createBoardLookupService();
const fitService = createFitService(db);

const authService = createAuthService(db, { sessionTtlMs });
const requireAuth = createRequireAuth(authService);

app.use('/api/auth', createAuthRoutes(authService, { sessionTtlMs }));
const aiAvailable = Boolean(config.openRouter.apiKey);
app.use(
  '/api/jobs',
  requireAuth,
  createJobRoutes(queueService, jobService, profileService, cvMatchService, { aiAvailable })
);
app.use(
  '/api/profile',
  requireAuth,
  createProfileRoutes(profileService, queueService, fitService, boardLookup, { aiAvailable })
);
app.use('/api/search', requireAuth, createSearchRoutes(queueService));

// Serve the built Svelte frontend (if present) so the Express server can host
// the whole app on a Raspberry Pi. Override the location with FRONTEND_DIST.
const frontendDist = process.env.FRONTEND_DIST
  ? path.resolve(process.env.FRONTEND_DIST)
  : path.resolve(process.cwd(), 'frontend', 'dist');

if (fs.existsSync(path.join(frontendDist, 'index.html'))) {
  app.use(express.static(frontendDist));
  app.get(/^\/(?!api(?:\/|$)).*$/, (_req: Request, res: Response) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err?.status === 413 || err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'File must be 5 MB or smaller.' });
    return;
  }
  logger.error(`Unhandled error: ${err.message}`, { stack: err.stack, url: req.originalUrl });
  res.status(500).json({ error: 'Internal Server Error' });
});

warnIfUnusedSerperKey();

app.listen(config.port, () => {
  logger.info(`🚀 ApplyPipe backend running on port ${config.port}`);
});
