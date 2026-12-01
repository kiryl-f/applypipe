import axios, { AxiosInstance } from 'axios';
import { cleanLocation, stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';

interface SerperJob {
  title?: unknown;
  companyName?: unknown;
  location?: unknown;
  description?: unknown;
  via?: unknown;
  relatedLinks?: unknown;
  postedAt?: unknown;
  extensions?: unknown;
}

interface SerperJobsResponse {
  jobs?: SerperJob[];
  error?: string;
  message?: string;
}

export interface GoogleJobsScraperOptions {
  apiKey: string;
  country?: string;
  titleTerms: string[];
  locations: string[];
  timeoutMs?: number;
  client?: AxiosInstance;
}

const ENDPOINT = 'https://google.serper.dev/jobs';

function countryCode(value: string | undefined): string {
  if (value && /^[a-z]{2}$/i.test(value)) return value.toLowerCase();
  return 'us';
}

function asText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

/** `via` is the board Google indexed. A leading "via " is Serper's label, not part of the name. */
export function sourceFromVia(via: unknown): string | undefined {
  const text = asText(via)?.replace(/^via\s+/i, '');
  if (!text) return undefined;
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || undefined;
}

/** Relative phrases such as "4 days ago" are not a posting date. */
export function postedAtIfDate(value: unknown): string | undefined {
  const text = asText(value);
  if (!text || /\bago\b/i.test(text)) return undefined;
  if (!/\b\d{4}\b/.test(text)) return undefined;
  if (Number.isNaN(Date.parse(text))) return undefined;
  return text;
}

function firstRelatedLink(links: unknown): string | undefined {
  if (!Array.isArray(links)) return undefined;
  for (const option of links) {
    if (!option || typeof option !== 'object') continue;
    const link = asText((option as { link?: unknown }).link);
    if (link) return link;
  }
  return undefined;
}

function postedAtFromJob(item: SerperJob): string | undefined {
  const direct = postedAtIfDate(item.postedAt);
  if (direct) return direct;
  if (!Array.isArray(item.extensions)) return undefined;
  for (const value of item.extensions) {
    const date = postedAtIfDate(value);
    if (date) return date;
  }
  return undefined;
}

function searchOrigin(locations: string[]): string | undefined {
  for (const place of locations) {
    const trimmed = place.trim();
    if (!trimmed || trimmed.toLowerCase() === 'remote') continue;
    return trimmed;
  }
  return undefined;
}

function redact(message: string): string {
  return message
    .replace(/api_key=[^&\s]+/gi, 'api_key=redacted')
    .replace(/(x-api-key['"]?\s*[:=]\s*['"]?)[^'",\s}]+/gi, '$1redacted');
}

function toJob(item: SerperJob): ScrapedJob | null {
  const title = asText(item.title);
  const url = firstRelatedLink(item.relatedLinks);
  if (!title || !url) return null;
  const description = asText(item.description);
  return {
    title,
    company: asText(item.companyName) || 'Unknown',
    url,
    description: description ? stripHtml(description) : '',
    location: cleanLocation(asText(item.location)),
    postedAt: postedAtFromJob(item),
    source: sourceFromVia(item.via),
  };
}

export function createGoogleJobsScraper(config: GoogleJobsScraperOptions): JobScraper {
  const { titleTerms, locations, timeoutMs = 20_000, client = axios } = config;
  const apiKey = config.apiKey.trim();
  const country = countryCode(config.country);
  const origin = searchOrigin(locations);

  return {
    name: 'google_jobs',
    company: 'Google Jobs',

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      if (!apiKey) return [];

      const terms = titleTerms
        .map((term) => term.trim())
        .filter(Boolean)
        .slice(0, 4);
      if (terms.length === 0) return [];

      const seen = new Set<string>();
      const results: ScrapedJob[] = [];
      let lastError: string | null = null;
      let successes = 0;

      for (const title of terms) {
        const body: Record<string, string> = {
          q: title,
          gl: country,
        };
        if (origin) body.location = origin;

        let res: { status: number; data?: SerperJobsResponse };
        try {
          res = await client.post<SerperJobsResponse>(ENDPOINT, body, {
            timeout: timeoutMs,
            signal: options.signal,
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-API-KEY': apiKey,
              'User-Agent': 'ApplyPipe/1.0',
            },
            validateStatus: () => true,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          lastError = redact(message);
          continue;
        }

        if (res.status < 200 || res.status >= 300) {
          lastError = redact(asText(res.data?.message) || asText(res.data?.error) || `status ${res.status}`);
          continue;
        }

        successes += 1;
        const jobs = Array.isArray(res.data?.jobs) ? res.data.jobs : [];
        for (const item of jobs) {
          const job = toJob(item);
          if (!job || seen.has(job.url)) continue;
          seen.add(job.url);
          results.push(job);
          if (typeof options.limit === 'number' && results.length >= options.limit) {
            return results;
          }
        }
      }

      if (successes === 0 && lastError) {
        throw new Error(`Google Jobs search failed: ${lastError}`);
      }

      return results;
    },
  };
}
