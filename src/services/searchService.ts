import sqlite3 from 'sqlite3';
import { Config } from '../config';
import { createAdzunaScraper } from '../scraper/sources/adzunaScraper';
import { createAshbyScraper } from '../scraper/sources/ashbyScraper';
import { createGreenhouseScraper } from '../scraper/sources/greenhouseScraper';
import { createLeverScraper } from '../scraper/sources/leverScraper';
import { JobScraper, ScrapedJob } from '../scraper/types';
import { logger } from '../utils/logger';
import { createJobService } from './jobService';
import { BoardRecord, createProfileService } from './profileService';
import { SearchSourceSummary } from './queueService';

const SAVE_CAP = 40;

export interface SearchRunResult {
  summaries: SearchSourceSummary[];
  notes: string[];
}

function sourceKind(scraperName: string): string {
  const kind = scraperName.split(':')[0]?.trim();
  return kind || 'manual';
}

function matchesLocation(job: ScrapedJob, locations: string[]): boolean {
  if (locations.length === 0) return true;
  const haystack = `${job.location ?? ''} ${job.title} ${job.description ?? ''}`.toLowerCase();
  return locations.some((location) => location && haystack.includes(location.toLowerCase()));
}

function normalizePostedAt(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function keywordScore(job: ScrapedJob, keywords: string[]): number {
  const terms = keywords.map((keyword) => keyword.toLowerCase().trim()).filter(Boolean);
  if (terms.length === 0) return 0;
  const haystack = `${job.title} ${job.description ?? ''}`.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += 1;
  }
  return score;
}

function rankForSave(jobs: ScrapedJob[], keywords: string[]): Array<{ job: ScrapedJob; score: number }> {
  return jobs
    .map((job, index) => ({ job, index, score: keywordScore(job, keywords) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ job, score }) => ({ job, score }));
}

function isUniqueConstraint(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String(err.code) : '';
  return code === 'SQLITE_CONSTRAINT';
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
  const clean = message.replace(/\s+/g, ' ').trim();
  return clean.length > 180 ? `${clean.slice(0, 177)}...` : clean;
}

export function createSearchService(db: sqlite3.Database, appConfig: Config) {
  const jobs = createJobService(db);
  const profiles = createProfileService(db);

  async function collect(
    scraper: JobScraper,
    keywords: string[],
    locations: string[],
    userId: number,
    seen: Set<string>,
    notes: string[]
  ): Promise<SearchSourceSummary> {
    const summary: SearchSourceSummary = {
      source: scraper.name,
      fetched: 0,
      saved: 0,
      skipped: 0,
      errors: 0,
    };

    let scraped: ScrapedJob[];
    try {
      scraped = await scraper.scrape({ keywords });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      summary.errors = 1;
      notes.push(`${scraper.name} failed: ${clip(message)}`);
      logger.error(`Search source failed: ${scraper.name}`, { error: message, userId });
      return summary;
    }

    summary.fetched = scraped.length;
    const located = locations.length > 0 ? scraped.filter((job) => matchesLocation(job, locations)) : scraped;
    summary.skipped += scraped.length - located.length;

    const ranked = rankForSave(located, keywords);
    const eligible = ranked.filter(({ job }) => job.url?.trim() && job.title?.trim());
    summary.skipped += ranked.length - eligible.length;
    const limited = eligible.slice(0, SAVE_CAP);
    summary.skipped += eligible.length - limited.length;
    const usingKeywords = keywords.some((keyword) => keyword.trim());
    if (eligible.length > SAVE_CAP) {
      notes.push(
        usingKeywords
          ? `${scraper.name} matched ${eligible.length} roles; saved the ${SAVE_CAP} strongest matches.`
          : `${scraper.name} matched ${eligible.length} roles; saved the first ${SAVE_CAP}.`
      );
    }

    for (const { job, score } of limited) {
      const url = job.url?.trim() ?? '';
      const title = job.title?.trim() ?? '';
      if (!url || !title) {
        summary.skipped += 1;
        continue;
      }
      if (seen.has(url)) {
        summary.skipped += 1;
        continue;
      }

      try {
        await jobs.saveJob({
          title,
          company: job.company?.trim() || 'Unknown',
          url,
          description: job.description?.trim() || '',
          location: job.location?.trim() || undefined,
          source: sourceKind(scraper.name),
          external_id: job.externalId,
          posted_at: normalizePostedAt(job.postedAt),
          status: 'new',
          match_score: score,
          user_id: userId,
        });
        seen.add(url);
        summary.saved += 1;
      } catch (err) {
        if (isUniqueConstraint(err)) {
          seen.add(url);
          summary.skipped += 1;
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
    const scrapers: JobScraper[] = [];

    for (const board of profile.boards) {
      if (!board.enabled) continue;
      const scraper = scraperForBoard(board);
      if (scraper) scrapers.push(scraper);
    }

    const adzunaId = appConfig.adzuna.appId.trim();
    const adzunaKey = appConfig.adzuna.appKey.trim();
    if (!adzunaId || !adzunaKey) {
      notes.push('Adzuna skipped: add ADZUNA_APP_ID and ADZUNA_APP_KEY to search beyond company boards.');
    } else if (profile.keywords.length === 0) {
      notes.push('Adzuna skipped: add at least one keyword to search the wider market.');
    } else {
      scrapers.push(
        createAdzunaScraper({
          appId: adzunaId,
          appKey: adzunaKey,
          country: appConfig.adzuna.country,
          keywords: profile.keywords,
          locations: profile.locations,
        })
      );
      if (profile.locations.length > 2 || profile.keywords.length > 4) {
        notes.push('Adzuna searched the first 4 keywords and the first 2 locations.');
      }
    }

    if (scrapers.length === 0) {
      notes.unshift('No sources were searched. Add a company board or an Adzuna API key.');
    }

    const seen = new Set((await jobs.listUrls()).map((url) => url.trim()));
    const summaries: SearchSourceSummary[] = [];
    for (const scraper of scrapers) {
      summaries.push(await collect(scraper, profile.keywords, profile.locations, userId, seen, notes));
    }

    const saved = summaries.reduce((count, item) => count + item.saved, 0);
    logger.info(`Search finished for user ${userId}`, { saved, sources: summaries.length });
    return { summaries, notes };
  }

  return { runForUser };
}
