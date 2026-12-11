import axios, { AxiosInstance } from 'axios';
import { isRemotePlace, remoteFromAnywhere, remoteLocation } from '../remoteLocation.js';
import { mentionsRemote, remoteVerdict } from '../remoteText.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';
import { createLinkedinFetch, LinkedinFetched, linkedinDetailUrl } from './linkedinFetch.js';
import { parseLinkedinJobDetailHtml, parseLinkedinSearchHtml } from './linkedinHtml.js';

const SEARCH_URL = 'https://www.linkedin.com/jobs/search';
const MAX_TITLES = 4;
const MAX_LOCATIONS = 2;
const MAX_REMOTE_REGIONS = 3;
const FAILURES_BEFORE_STOP = 2;
const KNOWN_DESCRIPTIONS_CAP = 2000;

export interface LinkedinScraperOptions {
  titleTerms: string[];
  locations: string[];
  /** Where remote roles may be based; empty or Anywhere searches worldwide. */
  remoteFrom?: string[];
  /** Descriptions cost a request each, so only roles this accepts get one. */
  wantsDescription?: (job: ScrapedJob) => boolean;
  /** Descriptions from earlier runs by LinkedIn job id; filled in as this run fetches more. */
  knownDescriptions?: Map<string, string>;
  detailLimit?: number;
  delayMs?: number;
  retryDelayMs?: number;
  maxAttempts?: number;
  timeoutMs?: number;
  client?: AxiosInstance;
}

export interface LinkedinSearch {
  keywords: string;
  location: string;
  remote: boolean;
}

function clean(values: string[], cap: number): string[] {
  return values
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, cap);
}

/**
 * LinkedIn has no "remote" place, and logged-out visitors can't filter by workplace type (f_WT is ignored),
 * so a remote location becomes a "<title> remote" search in each Remote-from region.
 */
export function planLinkedinSearches(titleTerms: string[], locations: string[], remoteFrom: string[] = []): LinkedinSearch[] {
  const places = clean(locations, MAX_LOCATIONS);
  const regions = remoteFromAnywhere(remoteFrom) ? ['Worldwide'] : clean(remoteFrom, MAX_REMOTE_REGIONS);
  const searches = new Map<string, LinkedinSearch>();
  for (const title of clean(titleTerms, MAX_TITLES)) {
    for (const place of places.length > 0 ? places : ['Worldwide']) {
      const planned = isRemotePlace(place)
        ? regions.map((region) => ({ keywords: `${title} remote`, location: region, remote: true }))
        : [{ keywords: title, location: place, remote: false }];
      for (const search of planned) searches.set(`${search.keywords}|${search.location}`.toLowerCase(), search);
    }
  }
  return [...searches.values()];
}

/** Takes one role per search in turn, so every title gets a share of the description budget. */
function takeTurns(jobs: ScrapedJob[], searchOf: Map<ScrapedJob, number>, first: (job: ScrapedJob) => boolean): ScrapedJob[] {
  const bySearch = new Map<number, ScrapedJob[]>();
  for (const job of jobs) {
    const key = searchOf.get(job) ?? 0;
    bySearch.set(key, [...(bySearch.get(key) ?? []), job]);
  }
  const queues = [...bySearch.values()].map((queue) => queue.sort((a, b) => Number(first(b)) - Number(first(a))));
  const ordered: ScrapedJob[] = [];
  for (let index = 0; ordered.length < jobs.length; index += 1) {
    for (const queue of queues) if (queue[index]) ordered.push(queue[index]);
  }
  return ordered;
}

function rememberIn(cache: Map<string, string>, id: string, description: string): void {
  if (!id || !description) return;
  cache.delete(id);
  cache.set(id, description);
  if (cache.size > KNOWN_DESCRIPTIONS_CAP) cache.delete(cache.keys().next().value as string);
}

function plural(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

export function createLinkedinScraper(config: LinkedinScraperOptions): JobScraper {
  const {
    titleTerms,
    locations,
    remoteFrom = [],
    wantsDescription = () => true,
    knownDescriptions = new Map<string, string>(),
    detailLimit = 25,
    delayMs = 5000,
    retryDelayMs = 10_000,
    maxAttempts = 4,
    timeoutMs = 20_000,
    client = axios,
  } = config;

  return {
    name: 'linkedin',
    company: 'LinkedIn',

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      const { signal } = options;
      const remember = (id: string, description: string) => rememberIn(knownDescriptions, id, description);
      const fetchHtml = createLinkedinFetch({ client, delayMs, retryDelayMs, maxAttempts, timeoutMs, signal });
      let failuresInRow = 0;
      let stopped = false;
      let succeeded = 0;
      let lastError: string | null = null;

      function record(result: LinkedinFetched): result is { ok: true; html: string } {
        if (result.ok) {
          succeeded += 1;
          failuresInRow = 0;
          return true;
        }
        lastError = result.reason;
        if (result.throttled) {
          failuresInRow += 1;
          stopped = failuresInRow >= FAILURES_BEFORE_STOP;
        }
        return false;
      }

      const results: ScrapedJob[] = [];
      const byUrl = new Map<string, ScrapedJob>();
      const fromRemoteSearch = new Set<ScrapedJob>();
      const searchOf = new Map<ScrapedJob, number>();

      const searches = planLinkedinSearches(titleTerms, locations, remoteFrom);
      search: for (const [index, search] of searches.entries()) {
        if (stopped) break;
        const page = await fetchHtml(SEARCH_URL, { keywords: search.keywords, location: search.location, f_TPR: 'r604800' });
        if (!record(page)) continue;
        for (const card of parseLinkedinSearchHtml(page.html)) {
          let job = byUrl.get(card.url);
          if (!job) {
            job = { ...card, description: '' };
            byUrl.set(card.url, job);
            searchOf.set(job, index);
            results.push(job);
          }
          if (search.remote) fromRemoteSearch.add(job);
          if (typeof options.limit === 'number' && results.length >= options.limit) break search;
        }
      }

      // Remote-search roles whose title doesn't settle it can only be confirmed by their description, so they go first.
      const unsettled = (job: ScrapedJob) => fromRemoteSearch.has(job) && remoteVerdict(job.title) === null;
      for (const job of results) job.description = knownDescriptions.get(job.externalId ?? '') ?? '';
      const wanted = takeTurns(
        results.filter((job) => !job.description && wantsDescription(job)),
        searchOf,
        unsettled
      );
      let described = 0;
      for (const job of wanted) {
        if (stopped || described >= detailLimit) break;
        const detail = await fetchHtml(linkedinDetailUrl(job.externalId ?? ''));
        if (record(detail)) {
          job.description = parseLinkedinJobDetailHtml(detail.html);
          described += 1;
          remember(job.externalId ?? '', job.description);
        }
      }

      for (const job of fromRemoteSearch) {
        if (mentionsRemote(job.title, job.description)) job.location = remoteLocation(job.location);
      }

      if (succeeded === 0 && lastError) {
        throw new Error(`LinkedIn search failed: ${lastError}`);
      }
      if (stopped) {
        options.onNote?.(`LinkedIn rate-limited this search; kept ${plural(results.length, 'role')} found before it stopped.`);
      } else if (wanted.length > described) {
        options.onNote?.(`LinkedIn: loaded descriptions for ${described} of ${plural(wanted.length, 'matching role')}.`);
      }
      return results;
    },
  };
}
