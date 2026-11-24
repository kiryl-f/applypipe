import axios, { AxiosInstance } from 'axios';
import { stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';

interface LeverPosting {
  id?: string;
  text?: string;
  hostedUrl?: string;
  descriptionPlain?: string;
  description?: string;
  createdAt?: number;
  categories?: {
    location?: string;
  };
}

export interface LeverScraperOptions {
  /** Lever site slug, the part after jobs.lever.co/ */
  site: string;
  companyName?: string;
  timeoutMs?: number;
  client?: AxiosInstance;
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
      const normalizedKeywords = (options.keywords ?? [])
        .map((keyword) => keyword.toLowerCase().trim())
        .filter(Boolean);
      const results: ScrapedJob[] = [];

      for (const item of rawJobs) {
        if (!item.text || !item.hostedUrl) continue;
        const title = item.text.trim();
        const description = (item.descriptionPlain || (item.description ? stripHtml(item.description) : '')).trim();

        if (normalizedKeywords.length > 0) {
          const haystack = `${title} ${description}`.toLowerCase();
          if (!normalizedKeywords.some((keyword) => haystack.includes(keyword))) continue;
        }

        results.push({
          title,
          company: companyName,
          url: item.hostedUrl.trim(),
          description,
          location: item.categories?.location?.trim() || undefined,
          externalId: item.id,
          postedAt: postedAtFromLever(item.createdAt),
        });

        if (typeof options.limit === 'number' && results.length >= options.limit) break;
      }

      return results;
    },
  };
}
