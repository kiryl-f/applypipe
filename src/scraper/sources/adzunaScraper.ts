import axios, { AxiosInstance } from 'axios';
import { cleanLocation, stripHtml } from '../html.js';
import { isRemotePlace, remoteLocation } from '../remoteLocation.js';
import { mentionsRemote } from '../remoteText.js';
import { JobScraper, ScrapedJob, ScrapeOptions } from '../types.js';
import { jobSourceHeaders } from '../userAgent.js';

interface AdzunaJob {
  id?: string | number;
  title?: string;
  description?: string;
  redirect_url?: string;
  created?: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
}

interface AdzunaResponse {
  results?: AdzunaJob[];
  exception?: string;
  display?: string;
}

export interface AdzunaScraperOptions {
  appId: string;
  appKey: string;
  country?: string;
  titleTerms: string[];
  locations: string[];
  timeoutMs?: number;
  client?: AxiosInstance;
}

function countryCode(value: string | undefined): string {
  if (value && /^[a-z]{2}$/i.test(value)) return value.toLowerCase();
  return 'us';
}

export function createAdzunaScraper(config: AdzunaScraperOptions): JobScraper {
  const { appId, appKey, titleTerms, locations, timeoutMs = 20_000, client = axios } = config;
  const country = countryCode(config.country);
  const endpoint = `https://api.adzuna.com/v1/api/jobs/${country}/search/1`;

  return {
    name: 'adzuna',
    company: 'Adzuna',

    async scrape(options: ScrapeOptions = {}): Promise<ScrapedJob[]> {
      const terms = titleTerms
        .map((term) => term.trim())
        .filter(Boolean)
        .slice(0, 4);
      if (terms.length === 0) return [];

      const places = locations
        .map((place) => place.trim())
        .filter(Boolean)
        .slice(0, 2);
      const wheres = places.length > 0 ? places : [undefined];
      const seen = new Set<string>();
      const results: ScrapedJob[] = [];
      let lastError: string | null = null;
      let successes = 0;

      for (const title of terms) {
        for (const where of wheres) {
          const params: Record<string, string | number> = {
            app_id: appId,
            app_key: appKey,
            results_per_page: 20,
            title_only: title,
            'content-type': 'application/json',
          };
          const remote = isRemotePlace(where);
          // Adzuna has no remote filter and finds nothing at where=remote, so remote searches require the word instead.
          if (remote) params.what_and = 'remote';
          else if (where) params.where = where;

          const res = await client.get<AdzunaResponse>(endpoint, {
            timeout: timeoutMs,
            signal: options.signal,
            params,
            headers: jobSourceHeaders(),
            validateStatus: () => true,
          });

          if (res.status < 200 || res.status >= 300) {
            lastError = res.data?.display || res.data?.exception || `status ${res.status}`;
            continue;
          }

          successes += 1;
          const jobs = Array.isArray(res.data?.results) ? res.data.results : [];
          for (const item of jobs) {
            if (!item.title || !item.redirect_url) continue;
            const url = item.redirect_url.trim();
            if (seen.has(url)) continue;
            seen.add(url);
            const title = item.title.trim();
            const description = item.description ? stripHtml(item.description) : '';
            const location = cleanLocation(item.location?.display_name) || (remote ? undefined : cleanLocation(where));
            results.push({
              title,
              company: item.company?.display_name?.trim() || 'Unknown',
              url,
              description,
              location: remote && mentionsRemote(title, description) ? remoteLocation(location) : location,
              externalId: item.id !== undefined ? String(item.id) : undefined,
              postedAt: item.created,
            });
            if (typeof options.limit === 'number' && results.length >= options.limit) {
              return results;
            }
          }
        }
      }

      if (successes === 0 && lastError) {
        throw new Error(`Adzuna search failed: ${lastError}`);
      }

      return results;
    },
  };
}
