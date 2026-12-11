import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AxiosInstance } from 'axios';
import { sourceIntervalNote } from '../../services/sourceInterval';
import { JOB_SOURCE_USER_AGENT } from '../userAgent';
import { REMOTEOK_MIN_INTERVAL_MS, createRemoteOkScraper } from './remoteokScraper';

const fixture = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/remoteok.json'), 'utf8')) as {
  position?: string;
  location?: string;
}[];

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function client(status: number, data: unknown = fixture) {
  const calls: { url: string; params?: unknown; headers?: Record<string, string> }[] = [];
  const http = {
    get: async (url: string, config: { params?: unknown; headers?: Record<string, string> } = {}) => {
      calls.push({ url, params: config.params, headers: config.headers });
      return { status, data };
    },
  } as unknown as AxiosInstance;
  return { http, calls };
}

test('remoteok maps roles, strips HTML, and keeps location restrictions', async () => {
  const { http } = client(200);
  const jobs = await createRemoteOkScraper({ client: http }).scrape();
  const restricted = jobs.find((job) => job.location === 'Remote · UK Only');
  const worldwide = jobs.find((job) => job.company === 'LILT' || job.location === 'Remote');

  assert.ok(restricted);
  assert.equal(restricted.source, 'remoteok');
  assert.equal(restricted.description?.includes('<'), false);
  assert.match(restricted.description ?? '', /TypeScript/);
  assert.ok(restricted.externalId);
  assert.ok(restricted.postedAt);
  assert.match(restricted.url, /^https:\/\/remoteOK\.com\//);
  assert.ok(worldwide);
  assert.equal(jobs.some((job) => !job.title), false);
  assert.equal(jobs.filter((job) => job.location === 'Remote').length >= 1, true);
  assert.equal(jobs.length, fixture.filter((job) => job.position).length);
});

test('remoteok requests the public feed without a tag filter and surfaces error statuses', async () => {
  const ok = client(200);
  await createRemoteOkScraper({ client: ok.http }).scrape();
  assert.equal(ok.calls[0]?.url, 'https://remoteok.com/api');
  assert.equal(ok.calls[0]?.params, undefined);
  assert.equal(ok.calls[0]?.headers?.['User-Agent'], JOB_SOURCE_USER_AGENT);

  await assert.rejects(() => createRemoteOkScraper({ client: client(500).http }).scrape(), /status 500/);
  await assert.rejects(() => createRemoteOkScraper({ client: client(404).http }).scrape(), /status 404/);
  await assert.rejects(
    () => createRemoteOkScraper({ client: client(200, { jobs: [] }).http }).scrape(),
    /unexpected response/
  );
});

test('remoteok waits 12 hours between fetches', () => {
  assert.equal(REMOTEOK_MIN_INTERVAL_MS, 12 * 60 * 60 * 1000);
  const checked = new Date(NOW - 3 * 60 * 60 * 1000).toISOString();
  assert.equal(
    sourceIntervalNote('RemoteOK', checked, NOW, REMOTEOK_MIN_INTERVAL_MS),
    'RemoteOK checked 3 hours ago; next check in 9 hours'
  );
});
