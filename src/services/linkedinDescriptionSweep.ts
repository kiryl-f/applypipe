import axios, { AxiosInstance } from 'axios';
import { createLinkedinFetch, linkedinDetailUrl } from '../scraper/sources/linkedinFetch';
import { parseLinkedinJobDetailHtml } from '../scraper/sources/linkedinHtml';
import { logger } from '../utils/logger';
import { JobService } from './jobService';

const PACE_MS = 15_000;
const IDLE_MS = 5 * 60_000;
const THROTTLE_BASE_MS = 60_000;
const THROTTLE_MAX_MS = 30 * 60_000;
const BATCH = 20;

export interface LinkedinDescriptionSweep {
  run(): Promise<void>;
}

/**
 * Fills in LinkedIn descriptions a search ran out of budget for, one request per call, so queue work
 * never waits behind it. Throttling backs off instead of retrying in place.
 */
export function createLinkedinDescriptionSweep(deps: {
  enabled: boolean;
  jobs: Pick<JobService, 'listMissingDescriptions' | 'updateDescription'>;
  client?: AxiosInstance;
  now?: () => number;
}): LinkedinDescriptionSweep {
  const now = deps.now ?? (() => Date.now());
  const fetchHtml = createLinkedinFetch({
    client: deps.client ?? axios,
    delayMs: 0,
    retryDelayMs: 0,
    maxAttempts: 1,
    timeoutMs: 20_000,
  });
  const unavailable = new Set<number>();
  let throttledInRow = 0;
  let nextRunAt = 0;

  function later(ms: number): void {
    nextRunAt = now() + ms;
  }

  return {
    async run(): Promise<void> {
      if (!deps.enabled || now() < nextRunAt) return;
      try {
        const candidates = await deps.jobs.listMissingDescriptions('linkedin', unavailable.size + BATCH);
        const job = candidates.find((candidate) => !unavailable.has(candidate.id));
        if (!job) return later(IDLE_MS);

        const result = await fetchHtml(linkedinDetailUrl(job.externalId));
        if (!result.ok && result.throttled) {
          throttledInRow += 1;
          const wait = Math.min(THROTTLE_BASE_MS * 2 ** (throttledInRow - 1), THROTTLE_MAX_MS);
          logger.warn(`LinkedIn description sweep throttled (${result.reason}); next try in ${Math.round(wait / 1000)}s`);
          return later(wait);
        }
        throttledInRow = 0;
        later(PACE_MS);

        const description = result.ok ? parseLinkedinJobDetailHtml(result.html) : '';
        if (!description) {
          unavailable.add(job.id);
          logger.warn(`LinkedIn description unavailable for role #${job.id}: ${result.ok ? 'empty page' : result.reason}`);
          return;
        }
        await deps.jobs.updateDescription(job.id, job.userId, description);
      } catch (err) {
        later(THROTTLE_BASE_MS);
        logger.error(`LinkedIn description sweep failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };
}
