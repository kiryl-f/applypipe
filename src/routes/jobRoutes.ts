import { Router, Request, Response } from 'express';
import { isUniqueConstraint } from '../db/errors';
import { sessionUserId } from '../middleware/requireAuth';
import { CvMatchService } from '../services/cvMatchService';
import { FitReadContext, isJobStatus, JobDto, JobInput, JobListFilters, JobService, JobStatus } from '../services/jobService';
import { ProfileService } from '../services/profileService';
import { QueueService } from '../services/queueService';

const TITLE_MAX = 200;
const URL_MAX = 2000;
const TEXT_MAX = 50_000;
const NOTES_MAX = 10_000;

function routeParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function routeId(value: string | string[] | undefined): number {
  const id = Number(routeParam(value));
  return Number.isInteger(id) ? id : Number.NaN;
}

function queryString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    const trimmed = value[0].trim();
    return trimmed || undefined;
  }
  return undefined;
}

function fitFilter(value: unknown): JobListFilters['fit'] {
  return queryString(value) === 'unchecked' ? 'unchecked' : undefined;
}

function minFitFilter(value: unknown): JobListFilters['minFit'] {
  const raw = queryString(value);
  if (raw === '2' || raw === '3' || raw === '4' || raw === '5') return Number(raw) as 2 | 3 | 4 | 5;
  return undefined;
}

function postedWithinDays(value: unknown): number | undefined {
  const raw = queryString(value);
  if (!raw) return undefined;
  const days = Number(raw);
  if (days === 1 || days === 7 || days === 30 || days === 90) return days;
  return undefined;
}

function filtersFromQuery(userId: number, query: Request['query']): JobListFilters {
  return {
    userId,
    query: queryString(query.q),
    company: queryString(query.company),
    location: queryString(query.location),
    source: queryString(query.source),
    status: queryString(query.status),
    hasLetter: queryString(query.hasLetter),
    postedWithinDays: postedWithinDays(query.postedWithinDays),
    fit: fitFilter(query.fit),
    minFit: minFitFilter(query.minFit),
  };
}

async function saveManualJob(
  req: Request,
  res: Response,
  jobService: JobService,
  queueService: QueueService,
  fitContext: FitReadContext
): Promise<void> {
  const userId = sessionUserId(req);

  const body = (req.body ?? {}) as Record<string, unknown>;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  const company = typeof body.company === 'string' ? body.company.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const location = typeof body.location === 'string' ? body.location.trim() : '';

  if (!title || !url) {
    res.status(400).json({ error: 'Both "title" and "url" are required.' });
    return;
  }
  if (title.length > TITLE_MAX) {
    res.status(400).json({ error: `Title must be ${TITLE_MAX} characters or fewer.` });
    return;
  }
  if (url.length > URL_MAX || !/^https?:\/\//i.test(url)) {
    res.status(400).json({ error: 'Enter a full http(s) URL.' });
    return;
  }
  if (description.length > TEXT_MAX || location.length > 120 || company.length > 80) {
    res.status(400).json({ error: 'One of the fields is too long.' });
    return;
  }

  const existing = await jobService.findByUrl(url);
  if (existing) {
    res.status(409).json({ error: 'A job with this URL is already in your list.' });
    return;
  }
  if (await queueService.hasActiveUrl(url, userId)) {
    res.status(409).json({ error: 'This URL is already waiting in the queue.' });
    return;
  }

  const input: JobInput = {
    title,
    company: company || 'Unknown',
    url,
    description,
    location: location || undefined,
    source: 'manual',
    status: 'new',
    user_id: userId,
  };

  try {
    const { id } = await jobService.saveJob(input);
    const job = await jobService.getById(id, userId, fitContext);
    res.status(201).json({ job });
  } catch (err) {
    if (isUniqueConstraint(err)) {
      res.status(409).json({ error: 'A job with this URL is already in your list.' });
      return;
    }
    console.error(`Failed to save job (userId=${userId}):`, err);
    res.status(500).json({ error: 'Internal server error' });
  }
}

export function createJobRoutes(
  queueService: QueueService,
  jobService: JobService,
  profileService: ProfileService,
  cvMatchService: CvMatchService,
  options: { aiAvailable: boolean }
): Router {
  const router = Router();

  async function readFit(userId: number): Promise<FitReadContext> {
    const profile = await profileService.getProfile(userId);
    return { resume: profile.resume, aiAvailable: options.aiAvailable };
  }

  router.post('/enqueue', (req, res, next) => {
    readFit(sessionUserId(req))
      .then((fit) => saveManualJob(req, res, jobService, queueService, fit))
      .catch(next);
  });

  router.post('/', (req, res, next) => {
    readFit(sessionUserId(req))
      .then((fit) => saveManualJob(req, res, jobService, queueService, fit))
      .catch(next);
  });

  router.get('/', async (req: Request, res: Response) => {
    const userId = sessionUserId(req);

    try {
      const filters = filtersFromQuery(userId, req.query);
      const fit = await readFit(userId);
      const cvState = await cvMatchService.cvMatchState(userId);
      const sortCv =
        queryString(req.query.sort) === 'cv' && (cvState.state === 'ready' || cvState.state === 'building');
      const [list, facets] = await Promise.all([
        jobService.listJobs(
          filters,
          fit,
          sortCv ? { cvSort: (ids) => cvMatchService.previews(userId, ids) } : undefined
        ),
        jobService.listFacets(filters),
      ]);
      res.json({
        count: list.jobs.length,
        matched: list.matched,
        total: list.total,
        truncated: list.truncated,
        counts: list.counts,
        jobs: list.jobs,
        facets,
        cvMatch: {
          state: cvState.state,
          embedded: cvState.embedded,
          total: cvState.total,
          model: cvState.model,
        },
      });
    } catch (err) {
      console.error(`Failed to fetch jobs (userId=${userId}):`, err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.get('/queue', async (req, res) => {
    const userId = sessionUserId(req);
    try {
      const summary = await queueService.getQueueSummary(userId);
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch queue status' });
    }
  });

  router.get('/:id/cv-match', async (req, res) => {
    const userId = sessionUserId(req);
    const id = routeId(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }
    try {
      const job = await jobService.getById(id, userId);
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      const cvState = await cvMatchService.cvMatchState(userId);
      const match =
        cvState.state === 'off' || cvState.state === 'no-cv'
          ? null
          : await cvMatchService.matchForRole(userId, id);
      res.json({
        state: cvState.state,
        model: cvState.model,
        match,
      });
    } catch (err) {
      console.error(`Failed to match CV (userId=${userId}, jobId=${id}):`, err);
      res.status(500).json({ error: 'Failed to match CV' });
    }
  });

  router.get('/:id', async (req, res) => {
    const userId = sessionUserId(req);
    const id = routeId(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }
    try {
      const job = await jobService.getById(id, userId, await readFit(userId));
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      res.json({ job });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch job' });
    }
  });

  router.post('/:id/cover-letter', async (req, res) => {
    const userId = sessionUserId(req);
    const id = routeId(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }

    try {
      const job = await jobService.getById(id, userId);
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      const profile = await profileService.getProfile(userId);
      if (!profile.resume.trim()) {
        res.status(400).json({
          error: 'Add a resume in search settings before writing a cover letter.',
        });
        return;
      }
      if (await queueService.hasPendingTask(userId, 'cover_letter', id)) {
        res.status(409).json({ error: 'A cover letter is already being written for this role.' });
        return;
      }

      const { queueId } = await queueService.enqueue(
        { type: 'cover_letter', userId, jobId: id },
        userId
      );
      res.status(202).json({
        queued: true,
        queueId,
        message: 'Cover letter queued.',
      });
    } catch (err) {
      console.error(`Failed to queue cover letter (userId=${userId}, jobId=${id}):`, err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.patch('/:id', async (req, res) => {
    const userId = sessionUserId(req);
    const id = routeId(req.params.id);
    const body = (req.body ?? {}) as {
      coverLetter?: unknown;
      status?: unknown;
      description?: unknown;
      notes?: unknown;
    };

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }
    if (body.coverLetter !== undefined && typeof body.coverLetter !== 'string') {
      res.status(400).json({ error: 'coverLetter must be a string' });
      return;
    }
    if (body.coverLetter !== undefined && body.coverLetter.length > TEXT_MAX) {
      res.status(400).json({ error: 'Cover letter is too long.' });
      return;
    }
    if (body.description !== undefined && typeof body.description !== 'string') {
      res.status(400).json({ error: 'description must be a string' });
      return;
    }
    if (body.description !== undefined && body.description.length > TEXT_MAX) {
      res.status(400).json({ error: 'Description is too long.' });
      return;
    }
    if (body.notes !== undefined && typeof body.notes !== 'string') {
      res.status(400).json({ error: 'notes must be a string' });
      return;
    }
    if (body.notes !== undefined && body.notes.length > NOTES_MAX) {
      res.status(400).json({ error: 'Notes are too long.' });
      return;
    }
    if (body.status !== undefined && !isJobStatus(body.status)) {
      res.status(400).json({ error: 'status must be new, saved, applied, or passed' });
      return;
    }
    if (
      body.coverLetter === undefined &&
      body.status === undefined &&
      body.description === undefined &&
      body.notes === undefined
    ) {
      res.status(400).json({ error: 'Nothing to update' });
      return;
    }

    try {
      if (typeof body.coverLetter === 'string') {
        const updated = await jobService.updateCoverLetter(id, userId, body.coverLetter);
        if (!updated) {
          res.status(404).json({ error: 'Job not found' });
          return;
        }
      }
      if (typeof body.description === 'string') {
        const updated = await jobService.updateDescription(id, userId, body.description.trim());
        if (!updated) {
          res.status(404).json({ error: 'Job not found' });
          return;
        }
      }
      if (typeof body.notes === 'string') {
        const updated = await jobService.updateNotes(id, userId, body.notes.trim());
        if (!updated) {
          res.status(404).json({ error: 'Job not found' });
          return;
        }
      }
      if (isJobStatus(body.status)) {
        const updated = await jobService.updateStatus(id, userId, body.status as JobStatus);
        if (!updated) {
          res.status(404).json({ error: 'Job not found' });
          return;
        }
      }
      const job: JobDto | null = await jobService.getById(id, userId, await readFit(userId));
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      res.json({ ok: true, id, coverLetter: job.coverLetter, status: job.status, job });
    } catch (err) {
      res.status(500).json({ error: 'Failed to update job' });
    }
  });

  router.delete('/:id', async (req, res) => {
    const userId = sessionUserId(req);
    const id = routeId(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid job ID' });
      return;
    }
    try {
      const removed = await jobService.deleteJob(id, userId);
      if (!removed) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete job' });
    }
  });

  return router;
}
