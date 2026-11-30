import axios, { AxiosInstance } from 'axios';
import { cleanLocation, stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';

interface LeverList {
  text?: string;
  content?: string;
}

interface LeverPosting {
  id?: string;
  text?: string;
  hostedUrl?: string;
  descriptionPlain?: string;
  description?: string;
  lists?: LeverList[];
  additionalPlain?: string;
  createdAt?: number;
  categories?: {
    location?: string;
    department?: string;
  };
}

export interface LeverScraperOptions {
  /** Lever site slug, the part after jobs.lever.co/ */
  site: string;
  companyName?: string;
  timeoutMs?: number;
  client?: AxiosInstance;
}

/** Lever splits responsibilities and requirements out of `descriptionPlain`. */
export function leverDescription(item: LeverPosting): string {
  const parts: string[] = [];
  const intro = (item.descriptionPlain || (item.description ? stripHtml(item.description) : '')).trim();
  if (intro) parts.push(intro);

  for (const list of item.lists ?? []) {
    const heading = typeof list.text === 'string' ? list.text.trim() : '';
    const body = typeof list.content === 'string' ? stripHtml(list.content) : '';
    if (heading && body) parts.push(`${heading}\n${body}`);
    else if (heading) parts.push(heading);
    else if (body) parts.push(body);
  }

  const extra = typeof item.additionalPlain === 'string' ? item.additionalPlain.trim() : '';
  if (extra) parts.push(extra);
  return parts.join('\n\n').trim();
}

function postedAtFromLever(createdAt: number | undefined): string | undefined {
  if (!createdAt || !Number.isFinite(createdAt)) return undefined;
  const millis = createdAt < 10_000_000_000 ? createdAt * 1000 : createdAt;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function createLeverScraper(config: LeverScraperOptions): JobScraper {
  const { site, companyName = site, timeoutMs = 20_000, client = axios } = config;
  const endpoint = `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;

  return {
    name: `lever:${site}`,
    company: companyName,

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      const res = await client.get<LeverPosting[] | { error?: string }>(endpoint, {
        timeout: timeoutMs,
        signal: options.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ApplyPipe/1.0',
        },
        validateStatus: () => true,
      });

      if (res.status < 200 || res.status >= 300) {
        const detail =
          res.data && !Array.isArray(res.data) && typeof res.data.error === 'string' ? `: ${res.data.error}` : '';
        throw new Error(`Lever API (${site}) failed with status ${res.status}${detail}`);
      }

      const rawJobs = Array.isArray(res.data) ? res.data : [];
      const results: ScrapedJob[] = [];

      for (const item of rawJobs) {
        if (!item.text || !item.hostedUrl) continue;
        const description = leverDescription(item);

        results.push({
          title: item.text.trim(),
          company: companyName,
          url: item.hostedUrl.trim(),
          description,
          location: cleanLocation(item.categories?.location),
          department: item.categories?.department?.trim() || undefined,
          externalId: item.id,
          postedAt: postedAtFromLever(item.createdAt),
        });

        if (typeof options.limit === 'number' && results.length >= options.limit) break;
      }

      return results;
    },
  };
}
