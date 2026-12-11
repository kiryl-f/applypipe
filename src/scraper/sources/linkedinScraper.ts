import axios, { AxiosInstance } from 'axios';
import { remoteFromAnywhere, remoteLocation } from '../remoteLocation.js';
import { mentionsRemote, remoteVerdict } from '../remoteText.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';
import { parseLinkedinJobDetailHtml, parseLinkedinSearchHtml } from './linkedinHtml.js';

const SEARCH_URL = 'https://www.linkedin.com/jobs/search';
const DETAIL_URL = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REMOTE_PLACE = /^\s*remote\s*$/i;
const MAX_TITLES = 4;
const MAX_LOCATIONS = 2;
const MAX_REMOTE_REGIONS = 3;
const FAILURES_BEFORE_STOP = 2;

export interface LinkedinScraperOptions {
  titleTerms: string[];
  locations: string[];
  /** Where remote roles may be based; empty or Anywhere searches worldwide. */
  remoteFrom?: string[];
  /** Descriptions cost a request each, so only roles this accepts get one. */
  wantsDescription?: (job: ScrapedJob) => boolean;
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

type Fetched = { ok: true; html: string } | { ok: false; throttled: boolean; reason: string };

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
      const planned = REMOTE_PLACE.test(place)
        ? regions.map((region) => ({ keywords: `${title} remote`, location: region, remote: true }))
        : [{ keywords: title, location: place, remote: false }];
      for (const search of planned) searches.set(`${search.keywords}|${search.location}`.toLowerCase(), search);
    }
  }
  return [...searches.values()];
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason ?? new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms + Math.floor(Math.random() * Math.min(ms, 2000)));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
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

function plural(count: number, noun: string): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

export function createLinkedinScraper(config: LinkedinScraperOptions): JobScraper {
  const {
    titleTerms,
    locations,
    remoteFrom = [],
    wantsDescription = () => true,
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
      let requests = 0;
      let failuresInRow = 0;
      let stopped = false;
      let succeeded = 0;
      let lastError: string | null = null;

      // LinkedIn answers a share of logged-out requests with 429 or 999 at random; a pause and retry gets through.
      async function fetchHtml(url: string, params?: Record<string, string>): Promise<Fetched> {
        let reason = 'no response';
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
          await wait(attempt === 1 ? (requests > 0 ? delayMs : 0) : retryDelayMs * (attempt - 1), signal);
          requests += 1;
          try {
            const res = await client.get<string>(url, {
              params,
              signal,
              timeout: timeoutMs,
              responseType: 'text',
              validateStatus: () => true,
              headers: {
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'User-Agent': USER_AGENT,
              },
            });
            if (res.status >= 200 && res.status < 300) return { ok: true, html: String(res.data ?? '') };
            reason = `status ${res.status}`;
            if (res.status !== 429 && res.status !== 999) return { ok: false, throttled: false, reason };
          } catch (err) {
            if (signal?.aborted) throw err;
            reason = err instanceof Error ? err.message : String(err);
          }
        }
        return { ok: false, throttled: true, reason };
      }

      function record(result: Fetched): result is { ok: true; html: string } {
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
      const wanted = takeTurns(results.filter(wantsDescription), searchOf, unsettled);
      let described = 0;
      for (const job of wanted) {
        if (stopped || described >= detailLimit) break;
        const detail = await fetchHtml(`${DETAIL_URL}/${job.externalId}`);
        if (record(detail)) {
          job.description = parseLinkedinJobDetailHtml(detail.html);
          described += 1;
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
