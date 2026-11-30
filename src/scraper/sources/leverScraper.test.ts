import assert from 'node:assert/strict';
import test from 'node:test';
import { AxiosInstance } from 'axios';
import { createLeverScraper } from './leverScraper';

const fixture = {
  id: 'abc',
  text: 'Backend Engineer',
  hostedUrl: 'https://jobs.lever.co/spotify/abc',
  descriptionPlain: 'Build systems that stay up.',
  lists: [
    {
      text: 'Requirements',
      content: '<ul><li>Go</li><li>Distributed systems</li></ul>',
    },
  ],
  additionalPlain: 'Visa support available.',
  categories: { location: 'Stockholm' },
};

test('lever scraper keeps the requirements section in the description', async () => {
  const scraper = createLeverScraper({
    site: 'spotify',
    companyName: 'Spotify',
    client: {
      get: async () => ({ status: 200, data: [fixture, { text: 'Skip me' }] }),
    } as unknown as AxiosInstance,
  });

  const jobs = await scraper.scrape();
  const description = jobs[0]?.description ?? '';

  assert.equal(jobs.length, 1);
  assert.equal(description.includes('<'), false);
  assert.match(description, /Build systems that stay up/);
  assert.match(description, /Requirements/);
  assert.match(description, /Distributed systems/);
  assert.match(description, /Visa support available/);
  assert.ok(description.trim().length > 0);
});
