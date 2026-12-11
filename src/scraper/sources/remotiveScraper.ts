import axios, { AxiosInstance } from 'axios';
import { isoTimestamp } from '../postedAt.js';
import { remoteLocation, remoteRegionsFromText } from '../remoteLocation.js';
import { stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';
import { jobSourceHeaders } from '../userAgent.js';

/** Official docs advise at most 4 fetches a day. 12 hours stays inside that. */
export const REMOTIVE_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;

const ENDPOINT = 'https://remotive.com/api/remote-jobs';

interface RemotiveJob {
  id?: number | string;
  url?: string;
  title?: string;
  company_name?: string;
  description?: string;
  publication_date?: string;
  candidate_required_location?: string;
}

interface RemotiveResponse {
  jobs?: RemotiveJob[];
}

export interface RemotiveScraperOptions {
  timeoutMs?: number;
  client?: AxiosInstance;
}

export function createRemotiveScraper(config: RemotiveScraperOptions = {}): JobScraper {
  const { timeoutMs = 20_000, client = axios } = config;

  return {
    name: 'remotive',
    company: 'Remotive',

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      // Documented `category=software-dev` param. As of Dec 2026 the public API
      // still returns the full delayed feed (~13 roles across categories); we
      // send the category anyway so filtering works if Remotive enables it.
      const res = await client.get<RemotiveResponse>(ENDPOINT, {
        timeout: timeoutMs,
        signal: options.signal,
        params: { category: 'software-dev' },
        headers: jobSourceHeaders(),
        validateStatus: () => true,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Remotive API failed with status ${res.status}`);
      }
      if (!Array.isArray(res.data?.jobs)) {
        throw new Error('Remotive API returned an unexpected response');
      }

      const results: ScrapedJob[] = [];
      for (const item of res.data.jobs) {
        const title = item.title?.trim();
        const url = item.url?.trim();
        if (!title || !url) continue;
        const regions = remoteRegionsFromText(item.candidate_required_location);
        results.push({
          title,
          company: item.company_name?.trim() || 'Unknown',
          url,
          description: item.description ? stripHtml(item.description) : '',
          location: remoteLocation(item.candidate_required_location),
          remoteRegions: regions,
          externalId: item.id !== undefined && item.id !== null ? String(item.id) : undefined,
          postedAt: isoTimestamp(item.publication_date),
          source: 'remotive',
        });
        if (typeof options.limit === 'number' && results.length >= options.limit) break;
      }
      return results;
    },
  };
}
