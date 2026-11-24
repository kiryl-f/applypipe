import axios, { AxiosInstance } from 'axios';
import { stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';

interface AshbyJob {
  id?: string;
  title?: string;
  location?: string;
  jobUrl?: string;
  publishedAt?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  isRemote?: boolean;
}

interface AshbyBoardResponse {
  jobs?: AshbyJob[];
}

export interface AshbyScraperOptions {
  /** Ashby board name, the part after jobs.ashbyhq.com/ */
  boardName: string;
  companyName?: string;
  timeoutMs?: number;
  client?: AxiosInstance;
}

function readLocation(job: AshbyJob): string | undefined {
  const location = job.location?.trim() || '';
  if (job.isRemote && !/remote/i.test(location)) {
    return location ? `${location} · Remote` : 'Remote';
  }
  return location || undefined;
}

export function createAshbyScraper(config: AshbyScraperOptions): JobScraper {
  const { boardName, companyName = boardName, timeoutMs = 20_000, client = axios } = config;
  const endpoint = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(boardName)}`;

  return {
    name: `ashby:${boardName}`,

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      const res = await client.get<AshbyBoardResponse>(endpoint, {
        timeout: timeoutMs,
        signal: options.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ApplyPipe/1.0',
        },
        validateStatus: () => true,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Ashby API (${boardName}) failed with status ${res.status}`);
      }

      const rawJobs = Array.isArray(res.data?.jobs) ? res.data.jobs : [];
      const normalizedKeywords = (options.keywords ?? [])
        .map((keyword) => keyword.toLowerCase().trim())
        .filter(Boolean);
      const results: ScrapedJob[] = [];

      for (const item of rawJobs) {
        if (!item.title || !item.jobUrl) continue;
        const title = item.title.trim();
        const description = (
          item.descriptionPlain || (item.descriptionHtml ? stripHtml(item.descriptionHtml) : '')
        ).trim();

        if (normalizedKeywords.length > 0) {
          const haystack = `${title} ${description}`.toLowerCase();
          if (!normalizedKeywords.some((keyword) => haystack.includes(keyword))) continue;
        }

        results.push({
          title,
          company: companyName,
          url: item.jobUrl.trim(),
          description,
          location: readLocation(item),
          externalId: item.id,
          postedAt: item.publishedAt,
        });

        if (typeof options.limit === 'number' && results.length >= options.limit) break;
      }

      return results;
    },
  };
}
