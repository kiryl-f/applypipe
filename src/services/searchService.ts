import sqlite3 from 'sqlite3';
import { Config } from '../config';
import { isUniqueConstraint } from '../db/errors';
import { cleanLocation } from '../scraper/html';
import { RemoteBoardId } from '../scraper/remoteBoards';
import { createAdzunaScraper } from '../scraper/sources/adzunaScraper';
import { createAshbyScraper } from '../scraper/sources/ashbyScraper';
import { createGreenhouseScraper } from '../scraper/sources/greenhouseScraper';
import { createHimalayasScraper } from '../scraper/sources/himalayasScraper';
import { createLeverScraper } from '../scraper/sources/leverScraper';
import { createLinkedinScraper } from '../scraper/sources/linkedinScraper';
import { createRemoteOkScraper } from '../scraper/sources/remoteokScraper';
import { createRemotiveScraper } from '../scraper/sources/remotiveScraper';
import { JobScraper, ScrapedJob } from '../scraper/types';
import { logger } from '../utils/logger';
import { createJobService } from './jobService';
import { BoardRecord, createProfileService } from './profileService';
import { SearchProgress, SearchSourceSummary } from './queueService';

interface CountedSourceSummary extends SearchSourceSummary {
  droppedTitle: number;
  droppedExcluded: number;
  droppedLocation: number;
  droppedRegion: number;
  dismissed: number;
  overCap: number;
  saveErrors: number;
}

const REMOTE_BOARD_NAMES = new Set<string>(['remotive', 'remoteok', 'himalayas']);
import { MatchCriteria, matchJob, titleMatches } from './searchMatch';
import { planRemoteFetches } from './sourceInterval';

const SAVE_CAP = 40;
const NEAR_MISS_CAP = 3;

function aggregateSearchCapNote(label: string, titleCount: number, locationCount: number): string | null {
  const limited: string[] = [];
  if (titleCount > 4) limited.push('the first 4 job titles');
  if (locationCount > 2) limited.push('the first 2 locations');
  if (limited.length === 0) return null;
  return `${label} searched ${limited.join(' and ')}.`;
}

export interface SearchRunResult {
  summaries: SearchSourceSummary[];
  notes: string[];
  locations: string[];
}

interface RankedJob {
  job: ScrapedJob;
  index: number;
  score: number;
  reasons: ReturnType<typeof matchJob>['reasons'];
}

export interface SearchRunHooks {
  onProgress?: (progress: SearchProgress) => Promise<void> | void;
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

function normalizePostedAt(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function createRemoteScraper(id: RemoteBoardId, titleTerms: string[]): JobScraper {
  if (id === 'remotive') return createRemotiveScraper();
  if (id === 'remoteok') return createRemoteOkScraper();
  return createHimalayasScraper({ titleTerms });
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

function emptySummary(scraper: JobScraper): CountedSourceSummary {
  return {
    source: scraper.name,
    company: scraper.company,
    fetched: 0,
    matched: 0,
    droppedTitle: 0,
    droppedExcluded: 0,
    droppedLocation: 0,
    droppedRegion: 0,
    alreadyHad: 0,
    dismissed: 0,
    added: 0,
    overCap: 0,
    saveErrors: 0,
    errors: 0,
    errorMessage: null,
    nearMisses: [],
  };
}

export interface SearchDependencies {
  /** When set, these sources are searched instead of the profile's boards. */
  scrapers?: JobScraper[];
  /** When set, used for due remote boards instead of the live clients. */
  remoteScrapers?: Partial<Record<RemoteBoardId, JobScraper>>;
  now?: () => number;
}

export function createSearchService(db: sqlite3.Database, appConfig: Config, deps: SearchDependencies = {}) {
  const jobs = createJobService(db);
  const profiles = createProfileService(db);
  // Lives as long as the worker, so frequent searches don't fetch the same LinkedIn description twice.
  const linkedinDescriptions = new Map<string, string>();

  async function collect(
    scraper: JobScraper,
    criteria: MatchCriteria,
    userId: number,
    jobUrls: Set<string>,
    dismissedUrls: Set<string>,
    jobRoleKeys: Set<string>,
    dismissedRoleKeys: Set<string>,
    notes: string[],
    report: (step: SearchProgress['step']) => Promise<void>
  ): Promise<CountedSourceSummary> {
    const summary = emptySummary(scraper);

    await report('fetching');
    let scraped: ScrapedJob[];
    try {
      scraped = await scraper.scrape({ onNote: (note) => notes.push(note) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      summary.errors = 1;
      summary.errorMessage = clip(message);
      logger.error(`Search source failed: ${scraper.name}`, { error: message, userId });
      return summary;
    }

    if (REMOTE_BOARD_NAMES.has(scraper.name)) {
      const checkedAt = new Date(deps.now ? deps.now() : Date.now()).toISOString();
      await profiles.markSourceChecked(userId, scraper.name as RemoteBoardId, checkedAt);
    }

    await report('matching');
    summary.fetched = scraped.length;
    const matched: RankedJob[] = [];
    scraped.forEach((job, index) => {
      const result = matchJob(job, criteria);
      if (!result.include) {
        const reject = result.reject;
        if (reject?.rule === 'excluded') {
          summary.droppedExcluded += 1;
          if (summary.nearMisses.length < NEAR_MISS_CAP && job.title?.trim()) {
            summary.nearMisses.push({ title: job.title.trim(), reason: 'excluded', detail: reject.detail });
          }
        } else if (reject?.rule === 'location') {
          summary.droppedLocation += 1;
          if (summary.nearMisses.length < NEAR_MISS_CAP && job.title?.trim()) {
            summary.nearMisses.push({ title: job.title.trim(), reason: 'location', detail: reject.detail });
          }
        } else if (reject?.rule === 'region') {
          summary.droppedRegion += 1;
          if (summary.nearMisses.length < NEAR_MISS_CAP && job.title?.trim()) {
            summary.nearMisses.push({ title: job.title.trim(), reason: 'region', detail: reject.detail });
          }
        } else {
          summary.droppedTitle += 1;
        }
        return;
      }
      summary.matched += 1;
      if (!job.url?.trim()) {
        summary.saveErrors += 1;
        return;
      }
      matched.push({ job, index, score: result.score, reasons: result.reasons });
    });

    const ranked = matched.slice().sort((a, b) => b.score - a.score || a.index - b.index);
    const fresh: RankedJob[] = [];
    for (const item of ranked) {
      const url = item.job.url.trim();
      const identity = roleKey(item.job.company?.trim() || 'Unknown', item.job.title);
      if (jobUrls.has(url) || (identity !== null && jobRoleKeys.has(identity))) {
        summary.alreadyHad += 1;
        jobUrls.add(url);
        if (identity) jobRoleKeys.add(identity);
        continue;
      }
      if (dismissedUrls.has(url) || (identity !== null && dismissedRoleKeys.has(identity))) {
        summary.dismissed += 1;
        dismissedUrls.add(url);
        if (identity) dismissedRoleKeys.add(identity);
        continue;
      }
      if (fresh.length >= SAVE_CAP) {
        summary.overCap += 1;
        jobUrls.add(url);
        if (identity) jobRoleKeys.add(identity);
        continue;
      }
      jobUrls.add(url);
      if (identity) jobRoleKeys.add(identity);
      fresh.push(item);
    }

    if (summary.overCap > 0) {
      notes.push(
        `${summary.company} matched ${fresh.length + summary.overCap} new roles; saved the ${SAVE_CAP} strongest.`
      );
    }

    await report('saving');
    for (const { job, score, reasons } of fresh) {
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
        summary.added += 1;
      } catch (err) {
        if (isUniqueConstraint(err)) {
          summary.alreadyHad += 1;
          continue;
        }
        summary.saveErrors += 1;
        summary.errors += 1;
        const message = err instanceof Error ? err.message : String(err);
        logger.error(`Failed to save scraped role from ${scraper.name}`, { error: message, url });
      }
    }

    return summary;
  }

  async function runForUser(userId: number, hooks: SearchRunHooks = {}): Promise<SearchRunResult> {
    const profile = await profiles.getProfile(userId);
    const notes: string[] = [];
    const locations = profile.locations;
    if (profile.titleTerms.length === 0) {
      return {
        summaries: [],
        notes: ['Add at least one job title in Profile before running a search.'],
        locations,
      };
    }

    const criteria: MatchCriteria = {
      titleTerms: profile.titleTerms,
      skills: profile.skills,
      excludeTerms: profile.excludeTerms,
      locations: profile.locations,
      remoteFrom: profile.remoteFrom,
    };
    const [urls, dismissed, roles] = await Promise.all([
      jobs.listUrls(),
      jobs.listDismissedUrls(userId),
      jobs.listRoleRefs(userId),
    ]);
    const jobUrls = new Set<string>();
    for (const url of urls) {
      const trimmed = url.trim();
      if (trimmed) jobUrls.add(trimmed);
    }
    const dismissedUrls = new Set<string>();
    for (const url of dismissed) {
      const trimmed = url.trim();
      if (trimmed) dismissedUrls.add(trimmed);
    }
    const jobRoleKeys = new Set<string>();
    const dismissedRoleKeys = new Set<string>();
    for (const role of roles) {
      const key = roleKey(role.company, role.title);
      if (!key) continue;
      if (role.dismissed) dismissedRoleKeys.add(key);
      else jobRoleKeys.add(key);
    }

    const scrapers: JobScraper[] = [];

    if (deps.scrapers) {
      scrapers.push(...deps.scrapers);
    } else {
      for (const board of profile.boards) {
        if (!board.enabled) continue;
        const scraper = scraperForBoard(board);
        if (scraper) scrapers.push(scraper);
      }
    }

    const includeRemote = deps.remoteScrapers !== undefined || deps.scrapers === undefined;
    if (includeRemote) {
      const checkedAt: Partial<Record<RemoteBoardId, string | null>> = {};
      for (const id of ['remotive', 'remoteok', 'himalayas'] as const) {
        checkedAt[id] = await profiles.getSourceCheckedAt(userId, id);
      }
      const now = deps.now ? deps.now() : Date.now();
      const plan = planRemoteFetches({ enabled: profile.remoteBoards, checkedAt, now });
      notes.push(...plan.notes);
      for (const id of plan.fetch) {
        const scraper = deps.remoteScrapers ? deps.remoteScrapers[id] : createRemoteScraper(id, profile.titleTerms);
        if (!scraper) continue;
        scrapers.push(scraper);
      }
    }

    const adzunaId = appConfig.adzuna.appId.trim();
    const adzunaKey = appConfig.adzuna.appKey.trim();
    if (!adzunaId || !adzunaKey) {
      notes.push('Adzuna skipped: add ADZUNA_APP_ID and ADZUNA_APP_KEY to search beyond company boards.');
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
      const adzunaNote = aggregateSearchCapNote('Adzuna', profile.titleTerms.length, profile.locations.length);
      if (adzunaNote) notes.push(adzunaNote);
    }

    if (appConfig.linkedin.enabled) {
      scrapers.push(
        createLinkedinScraper({
          titleTerms: profile.titleTerms,
          locations: profile.locations,
          remoteFrom: profile.remoteFrom,
          knownDescriptions: linkedinDescriptions,
          wantsDescription: (job) =>
            titleMatches(job.title, profile.titleTerms) && !jobUrls.has(job.url) && !dismissedUrls.has(job.url),
        })
      );
      const linkedinNote = aggregateSearchCapNote('LinkedIn', profile.titleTerms.length, profile.locations.length);
      if (linkedinNote) notes.push(linkedinNote);
    }

    if (scrapers.length === 0) {
      notes.unshift('No sources were searched. Add a company board or turn on a remote job board.');
    }

    const summaries: SearchSourceSummary[] = [];
    for (let index = 0; index < scrapers.length; index += 1) {
      const scraper = scrapers[index];
      const report = async (step: SearchProgress['step']): Promise<void> => {
        if (!hooks.onProgress) return;
        await hooks.onProgress({
          step,
          source: scraper.company,
          index: index + 1,
          total: scrapers.length,
          summaries: summaries.slice(),
          locations,
        });
      };
      summaries.push(
        await collect(
          scraper,
          criteria,
          userId,
          jobUrls,
          dismissedUrls,
          jobRoleKeys,
          dismissedRoleKeys,
          notes,
          report
        )
      );
    }

    const added = summaries.reduce((count, item) => count + item.added, 0);
    logger.info(`Search finished for user ${userId}`, { added, sources: summaries.length });
    return { summaries, notes, locations };
  }

  return { runForUser };
}
