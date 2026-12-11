import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AxiosInstance } from 'axios';
import { JOB_SOURCE_USER_AGENT } from '../userAgent';
import { sourceIntervalNote } from '../../services/sourceInterval';
import { REMOTIVE_MIN_INTERVAL_MS, createRemotiveScraper } from './remotiveScraper';

const fixture = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/remotive.json'), 'utf8')) as {
  jobs: { title?: string; candidate_required_location?: string }[];
};

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function client(status: number, data: unknown = fixture) {
  const calls: { url: string; params?: Record<string, string>; headers?: Record<string, string> }[] = [];
  const http = {
    get: async (url: string, config: { params?: Record<string, string>; headers?: Record<string, string> } = {}) => {
      calls.push({ url, params: config.params, headers: config.headers });
      return { status, data };
    },
  } as unknown as AxiosInstance;
  return { http, calls };
}

test('remotive maps roles, strips HTML, and keeps location restrictions', async () => {
  const { http } = client(200);
  const jobs = await createRemotiveScraper({ client: http }).scrape();
  const worldwide = jobs.find((job) => job.title === 'Full-Stack Developer');
  const restricted = jobs.find((job) => job.title === 'WordPress Theme & Plugin Developer');

  assert.equal(jobs.some((job) => !job.title), false);
  assert.equal(worldwide?.location, 'Remote');
  assert.equal(worldwide?.company, 'Fluence International, Inc.');
  assert.equal(worldwide?.source, 'remotive');
  assert.equal(worldwide?.externalId, '2091165');
  assert.equal(worldwide?.postedAt, '2026-11-29T18:56:57.000Z');
  assert.equal(worldwide?.url, 'https://remotive.com/remote-jobs/software-development/full-stack-developer-2091165');
  assert.equal(worldwide?.description?.includes('<'), false);
  assert.match(worldwide?.description ?? '', /TypeScript/);
  assert.equal(restricted?.location, 'Remote · Americas, LATAM, Canada, USA timezones');
  assert.equal(jobs.length, fixture.jobs.filter((job) => job.title).length);
});

test('remotive requests the software category and surfaces error statuses', async () => {
  const ok = client(200);
  await createRemotiveScraper({ client: ok.http }).scrape();
  assert.equal(ok.calls[0]?.url, 'https://remotive.com/api/remote-jobs');
  assert.deepEqual(ok.calls[0]?.params, { category: 'software-dev' });
  assert.equal(ok.calls[0]?.headers?.['User-Agent'], JOB_SOURCE_USER_AGENT);

  const failed = client(429);
  await assert.rejects(() => createRemotiveScraper({ client: failed.http }).scrape(), /status 429/);
  const missing = client(404);
  await assert.rejects(() => createRemotiveScraper({ client: missing.http }).scrape(), /status 404/);
  const weird = client(200, { jobs: 'nope' });
  await assert.rejects(() => createRemotiveScraper({ client: weird.http }).scrape(), /unexpected response/);
});

test('remotive waits 12 hours between fetches', () => {
  assert.equal(REMOTIVE_MIN_INTERVAL_MS, 12 * 60 * 60 * 1000);
  const checked = new Date(NOW - 3 * 60 * 60 * 1000).toISOString();
  assert.equal(
    sourceIntervalNote('Remotive', checked, NOW, REMOTIVE_MIN_INTERVAL_MS),
    'Remotive checked 3 hours ago; next check in 9 hours'
  );
  assert.equal(
    sourceIntervalNote('Remotive', new Date(NOW - REMOTIVE_MIN_INTERVAL_MS).toISOString(), NOW, REMOTIVE_MIN_INTERVAL_MS),
    null
  );
});
