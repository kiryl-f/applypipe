import axios, { AxiosInstance } from 'axios';
import { isoTimestamp } from '../postedAt.js';
import { remoteLocationList, remoteRegionsFromList } from '../remoteLocation.js';
import { stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';
import { jobSourceHeaders } from '../userAgent.js';

/** Search responses are cached for about an hour. 12 hours stays well under the shared keyless allowance. */
export const HIMALAYAS_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;

const ENDPOINT = 'https://himalayas.app/jobs/api/search';
const MAX_TITLES = 4;

interface HimalayasJob {
  title?: string;
  companyName?: string;
  applicationLink?: string;
  guid?: string;
  description?: string;
  locationRestrictions?: string[];
  pubDate?: number;
}

interface HimalayasResponse {
  jobs?: HimalayasJob[];
}

export interface HimalayasScraperOptions {
  titleTerms: string[];
  timeoutMs?: number;
  client?: AxiosInstance;
}

export function createHimalayasScraper(config: HimalayasScraperOptions): JobScraper {
  const { titleTerms, timeoutMs = 20_000, client = axios } = config;

  return {
    name: 'himalayas',
    company: 'Himalayas',

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      const titles: string[] = [];
      const seenTitles = new Set<string>();
      for (const term of titleTerms) {
        const title = term.trim();
        if (!title) continue;
        const key = title.toLowerCase();
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);
        titles.push(title);
        if (titles.length >= MAX_TITLES) break;
      }
      if (titles.length === 0) return [];

      const seen = new Set<string>();
      const results: ScrapedJob[] = [];
      let successes = 0;
      let lastStatus: number | null = null;

      for (const title of titles) {
        const res = await client.get<HimalayasResponse>(ENDPOINT, {
          timeout: timeoutMs,
          signal: options.signal,
          params: { q: title, sort: 'recent' },
          headers: jobSourceHeaders(),
          validateStatus: () => true,
        });

        if (res.status < 200 || res.status >= 300) {
          lastStatus = res.status;
          continue;
        }
        if (!Array.isArray(res.data?.jobs)) {
          throw new Error('Himalayas API returned an unexpected response');
        }
        successes += 1;

        for (const item of res.data.jobs) {
          const jobTitle = item.title?.trim();
          // Terms require Apply to use applicationLink unchanged, including utm_source.
          const url = item.applicationLink?.trim();
          if (!jobTitle || !url) continue;
          const key = item.guid?.trim() || url;
          if (seen.has(key)) continue;
          seen.add(key);
          results.push({
            title: jobTitle,
            company: item.companyName?.trim() || 'Unknown',
            url,
            description: item.description ? stripHtml(item.description) : '',
            location: remoteLocationList(item.locationRestrictions),
            remoteRegions: remoteRegionsFromList(item.locationRestrictions),
            externalId: item.guid?.trim() || undefined,
            postedAt: isoTimestamp(item.pubDate),
            source: 'himalayas',
          });
          if (typeof options.limit === 'number' && results.length >= options.limit) return results;
        }
      }

      if (successes === 0) {
        throw new Error(`Himalayas API failed with status ${lastStatus ?? 'unknown'}`);
      }
      return results;
    },
  };
}
