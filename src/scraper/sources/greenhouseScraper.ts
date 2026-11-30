import axios, { AxiosInstance } from 'axios';
import { cleanLocation, stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';

interface GreenhouseDepartment {
  name?: string;
}

interface GreenhouseJob {
  id: number;
  title?: string;
  absolute_url?: string;
  first_published?: string;
  updated_at?: string;
  content?: string;
  location?: { name?: string } | string;
  departments?: GreenhouseDepartment[];
}

interface GreenhouseBoardResponse {
  jobs?: GreenhouseJob[];
}

export interface GreenhouseScraperOptions {
  /** Greenhouse board slug (e.g., "vercel", "stripe", "cloudflare") */
  boardToken: string;
  /** Optional display name for the company; defaults to boardToken */
  companyName?: string;
  /** Request timeout in milliseconds; defaults to 20s */
  timeoutMs?: number;
  /** Optional axios instance (e.g., with shared interceptors); defaults to global axios */
  client?: AxiosInstance;
}

function readLocation(location: GreenhouseJob['location']): string | undefined {
  if (!location) return undefined;
  if (typeof location === 'string') return cleanLocation(location);
  return cleanLocation(location.name);
}

function readDepartment(departments: GreenhouseDepartment[] | undefined): string | undefined {
  if (!Array.isArray(departments)) return undefined;
  const names: string[] = [];
  const seen = new Set<string>();
  for (const department of departments) {
    const name = department?.name?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names.length > 0 ? names.join(', ') : undefined;
}

export function createGreenhouseScraper(config: GreenhouseScraperOptions): JobScraper {
  const { boardToken, companyName = boardToken, timeoutMs = 20_000, client = axios } = config;
  const endpoint = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(
    boardToken
  )}/jobs?content=true`;

  return {
    name: `greenhouse:${boardToken}`,
    company: companyName,

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      const res = await client.get<GreenhouseBoardResponse>(endpoint, {
        timeout: timeoutMs,
        signal: options.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ApplyPipe/1.0',
        },
        validateStatus: () => true,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Greenhouse API (${boardToken}) failed with status ${res.status}`);
      }

      const data = res.data;
      const rawJobs = Array.isArray(data?.jobs) ? data.jobs : [];
      const results: ScrapedJob[] = [];

      for (const item of rawJobs) {
        if (!item.title || !item.absolute_url) continue;

        results.push({
          title: item.title.trim(),
          company: companyName,
          url: item.absolute_url.trim(),
          description: item.content ? stripHtml(item.content) : '',
          location: readLocation(item.location),
          department: readDepartment(item.departments),
          externalId: String(item.id),
          postedAt: item.first_published || item.updated_at,
        });

        if (typeof options.limit === 'number' && results.length >= options.limit) {
          break;
        }
      }

      return results;
    },
  };
}
