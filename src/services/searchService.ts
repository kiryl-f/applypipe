import { AxiosInstance } from 'axios';
import sqlite3 from 'sqlite3';
import { Config } from '../config';
import { isUniqueConstraint } from '../db/errors';
import { cleanLocation } from '../scraper/html';
import { createAdzunaScraper } from '../scraper/sources/adzunaScraper';
import { createAshbyScraper } from '../scraper/sources/ashbyScraper';
import { createGoogleJobsScraper } from '../scraper/sources/googleJobsScraper';
import { createGreenhouseScraper } from '../scraper/sources/greenhouseScraper';
import { createLeverScraper } from '../scraper/sources/leverScraper';
import { JobScraper, ScrapedJob } from '../scraper/types';
import { logger } from '../utils/logger';
import { createJobService } from './jobService';
import { BoardRecord, createProfileService } from './profileService';
import { SearchSourceSummary } from './queueService';
import { MatchCriteria, matchJob } from './searchMatch';

const SAVE_CAP = 40;

export interface SearchRunResult {
  summaries: SearchSourceSummary[];
  notes: string[];
}

interface RankedJob {
  job: ScrapedJob;
  index: number;
  score: number;
  reasons: ReturnType<typeof matchJob>['reasons'];
}

function sourceKind(scraperName: string): string {
  const kind = scraperName.split(':')[0]?.trim();
  return kind || 'manual';
}

function normalizeRolePart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Same company and title after lowercasing and stripping punctuation and extra spaces. */
export function roleKey(company: string | null | undefined, title: string | null | undefined): string | null {
  const titlePart = normalizeRolePart(title ?? '');
  if (!titlePart) return null;
  const companyPart = normalizeRolePart(company ?? '') || 'unknown';
  return `${companyPart}|${titlePart}`;
}

export function googleJobsDue(lastAt: string | null, now: number, intervalMs: number): boolean {
  if (!lastAt) return true;
  const then = Date.parse(lastAt);
  if (Number.isNaN(then)) return true;
  return now - then >= intervalMs;
}

function googleJobsCapNote(hours: number): string {
  const span = hours === 1 ? 'hour' : `${hours} hours`;
  return `Google Jobs skipped: already searched in the last ${span}.`;
}

function normalizePostedAt(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function scraperForBoard(board: BoardRecord): JobScraper | null {
  if (board.source === 'greenhouse') {
    return createGreenhouseScraper({ boardToken: board.boardToken, companyName: board.companyName });
  }
  if (board.source === 'lever') {
    return createLeverScraper({ site: board.boardToken, companyName: board.companyName });
  }
  if (board.source === 'ashby') {
    return createAshbyScraper({ boardName: board.boardToken, companyName: board.companyName });
  }
  return null;
}

function clip(message: string): string {
  const clean = message
    .replace(/\s+/g, ' ')
    .replace(/api_key=[^&\s]+/gi, 'api_key=redacted')
    .replace(/(x-api-key['"]?\s*[:=]\s*['"]?)[^'",\s}]+/gi, '$1redacted')
    .trim();
  return clean.length > 180 ? `${clean.slice(0, 177)}...` : clean;
}

function emptySummary(scraper: JobScraper): SearchSourceSummary {
  return {
    source: scraper.name,
    company: scraper.company,
    fetched: 0,
    matched: 0,
    added: 0,
    alreadyHad: 0,
    errors: 0,
    errorMessage: null,
  };
}

export interface SearchDependencies {
  googleJobsClient?: AxiosInstance;
}

export function createSearchService(
  db: sqlite3.Database,
  appConfig: Config,
  deps: SearchDependencies = {}
) {
  const jobs = createJobService(db);
  const profiles = createProfileService(db);

  async function collect(
    scraper: JobScraper,
    criteria: MatchCriteria,
    userId: number,
    seen: Set<string>,
    roleKeys: Set<string>,
    notes: string[]
  ): Promise<SearchSourceSummary> {
    const summary = emptySummary(scraper);

    let scraped: ScrapedJob[];
    try {
      scraped = await scraper.scrape();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      summary.errors = 1;
      summary.errorMessage = clip(message);
      logger.error(`Search source failed: ${scraper.name}`, { error: message, userId });
      return summary;
    }

    summary.fetched = scraped.length;
    const matched: RankedJob[] = [];
    scraped.forEach((job, index) => {
      if (!job.url?.trim() || !job.title?.trim()) return;
      const result = matchJob(job, criteria);
      if (!result.include) return;
      matched.push({ job, index, score: result.score, reasons: result.reasons });
    });
    summary.matched = matched.length;

    const ranked = matched.slice().sort((a, b) => b.score - a.score || a.index - b.index);
    const reserved = new Set(seen);
    const fresh: RankedJob[] = [];
    for (const item of ranked) {
      const url = item.job.url.trim();
      const identity = roleKey(item.job.company?.trim() || 'Unknown', item.job.title);
      if (reserved.has(url) || (identity !== null && roleKeys.has(identity))) {
        summary.alreadyHad += 1;
        reserved.add(url);
        if (identity) roleKeys.add(identity);
        continue;
      }
      reserved.add(url);
      if (identity) roleKeys.add(identity);
      fresh.push(item);
    }

    const limited = fresh.slice(0, SAVE_CAP);
    if (fresh.length > SAVE_CAP) {
      notes.push(`${summary.company} matched ${fresh.length} new roles; saved the ${SAVE_CAP} strongest.`);
    }

    for (const { job, score, reasons } of limited) {
      const url = job.url.trim();
      const title = job.title.trim();
      try {
        await jobs.saveJob({
          title,
          company: job.company?.trim() || 'Unknown',
          url,
          description: job.description?.trim() || '',
          location: cleanLocation(job.location),
          source: job.source?.trim() || sourceKind(scraper.name),
          external_id: job.externalId,
          posted_at: normalizePostedAt(job.postedAt),
          status: 'new',
          match_score: score,
          match_reasons: JSON.stringify(reasons),
          user_id: userId,
        });
        seen.add(url);
        summary.added += 1;
      } catch (err) {
        if (isUniqueConstraint(err)) {
          seen.add(url);
          summary.alreadyHad += 1;
          continue;
        }
        summary.errors += 1;
        const message = err instanceof Error ? err.message : String(err);
        logger.error(`Failed to save scraped role from ${scraper.name}`, { error: message, url });
      }
    }

    return summary;
  }

  async function runForUser(userId: number): Promise<SearchRunResult> {
    const profile = await profiles.getProfile(userId);
    const notes: string[] = [];
    if (profile.titleTerms.length === 0) {
      return {
        summaries: [],
        notes: ['Add at least one job title in Profile before running a search.'],
      };
    }

    const criteria: MatchCriteria = {
      titleTerms: profile.titleTerms,
      skills: profile.skills,
      excludeTerms: profile.excludeTerms,
      locations: profile.locations,
    };
    const scrapers: JobScraper[] = [];

    for (const board of profile.boards) {
      if (!board.enabled) continue;
      const scraper = scraperForBoard(board);
      if (scraper) scrapers.push(scraper);
    }

    const adzunaId = appConfig.adzuna.appId.trim();
    const adzunaKey = appConfig.adzuna.appKey.trim();
    if (!adzunaId || !adzunaKey) {
      notes.push('Adzuna skipped: add an API key to search beyond company boards.');
    } else {
      scrapers.push(
        createAdzunaScraper({
          appId: adzunaId,
          appKey: adzunaKey,
          country: appConfig.adzuna.country,
          titleTerms: profile.titleTerms,
          locations: profile.locations,
        })
      );
      const limited: string[] = [];
      if (profile.titleTerms.length > 4) limited.push('the first 4 job titles');
      if (profile.locations.length > 2) limited.push('the first 2 locations');
      if (limited.length > 0) {
        notes.push(`Adzuna searched ${limited.join(' and ')}.`);
      }
    }

    const serperKey = appConfig.serper.apiKey.trim();
    if (!serperKey) {
      notes.push('Google Jobs skipped: add a Serper key to include LinkedIn listings.');
    } else {
      const lastAt = await profiles.getGoogleJobsAt(userId);
      const intervalMs = appConfig.serper.intervalHours * 60 * 60 * 1000;
      if (!googleJobsDue(lastAt, Date.now(), intervalMs)) {
        notes.push(googleJobsCapNote(appConfig.serper.intervalHours));
      } else {
        scrapers.push(
          createGoogleJobsScraper({
            apiKey: serperKey,
            country: appConfig.adzuna.country,
            titleTerms: profile.titleTerms,
            locations: profile.locations,
            client: deps.googleJobsClient,
          })
        );
        if (profile.titleTerms.length > 4) {
          notes.push('Google Jobs searched the first 4 job titles.');
        }
      }
    }

    if (scrapers.length === 0) {
      notes.unshift('No sources were searched. Add a company board or an Adzuna API key.');
    }

    const [urls, dismissed, roles] = await Promise.all([
      jobs.listUrls(),
      jobs.listDismissedUrls(userId),
      jobs.listRoleRefs(userId),
    ]);
    const seen = new Set<string>();
    for (const url of [...urls, ...dismissed]) {
      const trimmed = url.trim();
      if (trimmed) seen.add(trimmed);
    }
    const roleKeys = new Set<string>();
    for (const role of roles) {
      const key = roleKey(role.company, role.title);
      if (key) roleKeys.add(key);
    }

    const summaries: SearchSourceSummary[] = [];
    for (const scraper of scrapers) {
      if (scraper.name === 'google_jobs') {
        await profiles.markGoogleJobsAttempt(userId, new Date().toISOString());
      }
      summaries.push(await collect(scraper, criteria, userId, seen, roleKeys, notes));
    }

    const added = summaries.reduce((count, item) => count + item.added, 0);
    logger.info(`Search finished for user ${userId}`, { added, sources: summaries.length });
    return { summaries, notes };
  }

  return { runForUser };
}
