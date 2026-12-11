import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AxiosInstance } from 'axios';
import { sourceIntervalNote } from '../../services/sourceInterval';
import { JOB_SOURCE_USER_AGENT } from '../userAgent';
import { HIMALAYAS_MIN_INTERVAL_MS, createHimalayasScraper } from './himalayasScraper';

const fixture = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/himalayas.json'), 'utf8')) as {
  jobs: { title?: string; applicationLink?: string; guid?: string }[];
};

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function client(handler: (url: string, params?: Record<string, string>) => { status: number; data: unknown }) {
  const calls: { url: string; params?: Record<string, string>; headers?: Record<string, string> }[] = [];
  const http = {
    get: async (url: string, config: { params?: Record<string, string>; headers?: Record<string, string> } = {}) => {
      calls.push({ url, params: config.params, headers: config.headers });
      return handler(url, config.params);
    },
  } as unknown as AxiosInstance;
  return { http, calls };
}

test('himalayas maps roles, strips HTML, and keeps location restrictions', async () => {
  const { http } = client(() => ({ status: 200, data: fixture }));
  const jobs = await createHimalayasScraper({ titleTerms: ['Full Stack Engineer'], client: http }).scrape();
  const brazil = jobs.find((job) => job.location === 'Remote · Brazil');
  const open = jobs.find((job) => job.location === 'Remote');
  const long = jobs.find((job) => job.location?.includes('+'));

  assert.ok(brazil);
  assert.equal(brazil.source, 'himalayas');
  assert.match(brazil.url, /^https:\/\/himalayas\.app\/companies\//);
  assert.match(brazil.url, /utm_source=api/);
  assert.equal(brazil.description?.includes('<'), false);
  assert.match(brazil.description ?? '', /TypeScript/);
  assert.ok(brazil.externalId);
  assert.ok(brazil.postedAt);
  assert.ok(open);
  assert.ok(long);
  assert.match(long.location ?? '', /^Remote · Anguilla, Antigua and Barbuda, Argentina, Aruba \+ \d+ more$/);
  assert.equal(jobs.length, fixture.jobs.filter((job) => job.title && job.applicationLink).length);
});

test('himalayas searches each title on the recent page and surfaces error statuses', async () => {
  const ok = client(() => ({ status: 200, data: fixture }));
  const jobs = await createHimalayasScraper({
    titleTerms: ['Full Stack Engineer', 'Full Stack Developer', '  ', 'Full Stack Engineer'],
    client: ok.http,
  }).scrape();
  assert.equal(ok.calls.length, 2);
  assert.equal(ok.calls[0]?.url, 'https://himalayas.app/jobs/api/search');
  assert.deepEqual(ok.calls[0]?.params, { q: 'Full Stack Engineer', sort: 'recent' });
  assert.deepEqual(ok.calls[1]?.params, { q: 'Full Stack Developer', sort: 'recent' });
  assert.equal(ok.calls[0]?.headers?.['User-Agent'], JOB_SOURCE_USER_AGENT);
  assert.equal(jobs.length, fixture.jobs.filter((job) => job.title && job.applicationLink).length);

  const down = client(() => ({ status: 503, data: {} }));
  await assert.rejects(
    () => createHimalayasScraper({ titleTerms: ['Engineer'], client: down.http }).scrape(),
    /status 503/
  );
  let calls = 0;
  const mixed = client(() => {
    calls += 1;
    return calls === 1 ? { status: 500, data: {} } : { status: 200, data: fixture };
  });
  const recovered = await createHimalayasScraper({
    titleTerms: ['Full Stack Engineer', 'Full Stack Developer'],
    client: mixed.http,
  }).scrape();
  assert.ok(recovered.length > 0);
});

test('himalayas waits 12 hours between fetches', () => {
  assert.equal(HIMALAYAS_MIN_INTERVAL_MS, 12 * 60 * 60 * 1000);
  const checked = new Date(NOW - 3 * 60 * 60 * 1000).toISOString();
  assert.equal(
    sourceIntervalNote('Himalayas', checked, NOW, HIMALAYAS_MIN_INTERVAL_MS),
    'Himalayas checked 3 hours ago; next check in 9 hours'
  );
});
