import assert from 'node:assert/strict';
import test from 'node:test';
import type { AxiosInstance } from 'axios';
import { createAdzunaScraper } from './adzunaScraper';

const results = [
  {
    id: 1,
    title: 'Full Stack Engineer',
    description: 'This is a <b>fully remote</b> role.',
    redirect_url: 'https://www.adzuna.com/details/1',
    location: { display_name: 'US' },
  },
  {
    id: 2,
    title: 'Full Stack Developer',
    description: 'Join our London office; remote Fridays.',
    redirect_url: 'https://www.adzuna.com/details/2',
    location: { display_name: 'London, UK' },
  },
];

function scraperFor(locations: string[]) {
  const params: Record<string, unknown>[] = [];
  const client = {
    get: async (_url: string, config?: { params?: Record<string, unknown> }) => {
      params.push(config?.params ?? {});
      return { status: 200, data: { results } };
    },
  } as unknown as AxiosInstance;
  const scraper = createAdzunaScraper({ appId: 'id', appKey: 'key', titleTerms: ['full stack'], locations, client });
  return { scraper, params };
}

test('a remote location requires the word remote instead of sending it as a place', async () => {
  const { scraper, params } = scraperFor(['Remote']);
  const jobs = await scraper.scrape();

  assert.equal(params[0]?.what_and, 'remote');
  assert.equal(params[0]?.where, undefined);
  assert.deepEqual(
    jobs.map((job) => job.location),
    ['Remote · US', 'London, UK']
  );
});

test('a named location is sent as the place and roles keep their location', async () => {
  const { scraper, params } = scraperFor(['Berlin']);
  const jobs = await scraper.scrape();

  assert.equal(params[0]?.where, 'Berlin');
  assert.equal(params[0]?.what_and, undefined);
  assert.deepEqual(
    jobs.map((job) => job.location),
    ['US', 'London, UK']
  );
});
