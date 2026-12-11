import axios, { AxiosInstance } from 'axios';
import { isoTimestamp } from '../postedAt.js';
import { remoteLocation, remoteRegionsFromText } from '../remoteLocation.js';
import { stripHtml } from '../html.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';
import { jobSourceHeaders } from '../userAgent.js';

/** No published frequency cap. The feed is the latest ~100 roles, so 12 hours is enough. */
export const REMOTEOK_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;

const ENDPOINT = 'https://remoteok.com/api';

interface RemoteOkEntry {
  id?: number | string;
  url?: string;
  apply_url?: string;
  position?: string;
  company?: string;
  description?: string;
  date?: string;
  epoch?: number;
  location?: string;
  legal?: string;
}

export interface RemoteOkScraperOptions {
  timeoutMs?: number;
  client?: AxiosInstance;
}

export function createRemoteOkScraper(config: RemoteOkScraperOptions = {}): JobScraper {
  const { timeoutMs = 20_000, client = axios } = config;

  return {
    name: 'remoteok',
    company: 'RemoteOK',

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      // Public feed only (no title search). The API returns the latest ~100 roles.
      const res = await client.get<RemoteOkEntry[]>(ENDPOINT, {
        timeout: timeoutMs,
        signal: options.signal,
        headers: jobSourceHeaders(),
        validateStatus: () => true,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`RemoteOK API failed with status ${res.status}`);
      }
      if (!Array.isArray(res.data)) {
        throw new Error('RemoteOK API returned an unexpected response');
      }

      const results: ScrapedJob[] = [];
      for (const item of res.data) {
        if (item.legal && !item.position) continue;
        const title = item.position?.trim();
        const url = item.url?.trim() || item.apply_url?.trim();
        if (!title || !url) continue;
        const regions = remoteRegionsFromText(item.location);
        results.push({
          title,
          company: item.company?.trim() || 'Unknown',
          url,
          description: item.description ? stripHtml(item.description) : '',
          location: remoteLocation(item.location),
          remoteRegions: regions,
          externalId: item.id !== undefined && item.id !== null ? String(item.id) : undefined,
          postedAt: isoTimestamp(item.date) || isoTimestamp(item.epoch),
          source: 'remoteok',
        });
        if (typeof options.limit === 'number' && results.length >= options.limit) break;
      }
      return results;
    },
  };
}
