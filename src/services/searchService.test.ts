import assert from 'node:assert/strict';
import test from 'node:test';
import { AxiosInstance } from 'axios';
import sqlite3 from 'sqlite3';
import type { Config } from '../config';
import { setupDatabase } from '../db/database';
import { all, get, run } from '../db/query';
import { createJobService } from './jobService';
import { createProfileService } from './profileService';
import { createSearchService, googleJobsDue, roleKey } from './searchService';

const HOUR = 60 * 60 * 1000;

function testConfig(serper: Partial<Config['serper']> = {}): Config {
  return {
    port: 0,
    dbPath: ':memory:',
    secretToken: '',
    openRouter: { apiKey: '', model: '', fitModel: '', endpoint: '' },
    fitDailyCap: 200,
    adzuna: { appId: '', appKey: '', country: 'us' },
    serper: { apiKey: 'test-key', intervalHours: 24, ...serper },
    gemini: { apiKey: '', model: '', dimensions: 768, baseUrl: '' },
    embed: { provider: 'off', model: 'openai/text-embedding-3-small', dailyCap: 1000, sweep: false },
    mcp: { port: 0, token: '', userId: null },
    corsOrigin: '',
    sessionTtlMs: 1,
  };
}

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  return db;
}

function trackingClient(
  handler: () => { status: number; data: unknown },
  calls: Array<Record<string, string>>
): AxiosInstance {
  return {
    post: async (_url: string, data?: Record<string, string>) => {
      calls.push(data ?? {});
      return handler();
    },
  } as unknown as AxiosInstance;
}

const page = {
  jobs: [
    {
      title: 'Barista',
      companyName: 'Starbucks',
      location: 'Austin, TX',
      via: 'LinkedIn',
      description: 'Coffee drinks',
      extensions: ['4 days ago'],
      relatedLinks: [{ text: 'LinkedIn', link: 'https://www.linkedin.com/jobs/view/starbucks-barista' }],
    },
    {
      title: 'Barista',
      companyName: 'Blue Bottle',
      location: 'Austin, TX',
      via: 'Indeed',
      description: 'Coffee drinks',
      relatedLinks: [{ text: 'Indeed', link: 'https://www.indeed.com/viewjob?jk=blue-bottle' }],
    },
  ],
};

test('role keys ignore case, punctuation, and extra spaces', () => {
  assert.equal(roleKey('Starbucks, Inc.', 'Barista!'), roleKey('starbucks   inc', 'barista'));
  assert.equal(roleKey(null, 'Barista'), 'unknown|barista');
  assert.equal(roleKey('Acme', '   '), null);
});

test('google jobs is due again at the end of the interval', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  const recent = new Date(now - 24 * HOUR + 1).toISOString();
  const due = new Date(now - 24 * HOUR).toISOString();
  assert.equal(googleJobsDue(null, now, 24 * HOUR), true);
  assert.equal(googleJobsDue(recent, now, 24 * HOUR), false);
  assert.equal(googleJobsDue(due, now, 24 * HOUR), true);
  assert.equal(googleJobsDue('not a date', now, 24 * HOUR), true);
});

test('a missing Serper key skips Google Jobs and does not call the client', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, { titleTerms: ['Barista'], locations: ['Austin, TX'] });
  const calls: Array<Record<string, string>> = [];
  const search = createSearchService(db, testConfig({ apiKey: '' }), {
    googleJobsClient: trackingClient(() => {
      throw new Error('client should not be called');
    }, calls),
  });

  const result = await search.runForUser(1);

  assert.equal(calls.length, 0);
  assert.equal(result.summaries.length, 0);
  assert.ok(result.notes.includes('Google Jobs skipped: add a Serper key to include LinkedIn listings.'));
  assert.equal(await profiles.getGoogleJobsAt(1), null);
});

test('a run inside the 24 hour window does not call the client', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, { titleTerms: ['Barista'] });
  const stamp = new Date(Date.now() - 2 * HOUR).toISOString();
  await profiles.markGoogleJobsAttempt(1, stamp);
  const calls: Array<Record<string, string>> = [];
  const search = createSearchService(db, testConfig(), {
    googleJobsClient: trackingClient(() => {
      throw new Error('client should not be called');
    }, calls),
  });

  const result = await search.runForUser(1);

  assert.equal(calls.length, 0);
  assert.ok(result.notes.includes('Google Jobs skipped: already searched in the last 24 hours.'));
  assert.equal(await profiles.getGoogleJobsAt(1), stamp);
});

test('google jobs stores the board and skips a repeat run', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  const jobs = createJobService(db);
  await profiles.saveProfile(1, { titleTerms: ['Barista'], locations: ['Remote', 'Austin, TX'] });
  const calls: Array<Record<string, string>> = [];
  const search = createSearchService(db, testConfig(), {
    googleJobsClient: trackingClient(() => ({ status: 200, data: page }), calls),
  });

  const first = await search.runForUser(1);
  const saved = await all<{ title: string; company: string; source: string; url: string; posted_at: string | null }>(
    db,
    `SELECT title, company, source, url, posted_at FROM jobs WHERE user_id = 1 ORDER BY id`
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].q, 'Barista');
  assert.equal(calls[0].gl, 'us');
  assert.equal(calls[0].location, 'Austin, TX');
  assert.equal(first.summaries.length, 1);
  assert.equal(first.summaries[0].company, 'Google Jobs');
  assert.equal(first.summaries[0].added, 2);
  assert.deepEqual(
    saved.map((row) => row.source),
    ['linkedin', 'indeed']
  );
  assert.equal(saved[0].url, 'https://www.linkedin.com/jobs/view/starbucks-barista');
  assert.equal(saved[0].posted_at, null);
  assert.ok(await profiles.getGoogleJobsAt(1));

  const second = await search.runForUser(1);
  assert.equal(calls.length, 1);
  assert.ok(second.notes.includes('Google Jobs skipped: already searched in the last 24 hours.'));
  assert.equal((await jobs.listJobs({ userId: 1 })).jobs.length, 2);
});

test('the same company and title is skipped for passed and deleted roles', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  const jobs = createJobService(db);
  await profiles.saveProfile(1, { titleTerms: ['Barista'] });
  const passed = await jobs.saveJob({
    title: 'Barista!',
    company: 'Starbucks Inc',
    url: 'https://boards.greenhouse.io/starbucks/jobs/1',
    source: 'greenhouse',
    status: 'passed',
    user_id: 1,
  });
  assert.ok(passed.id);
  const removed = await jobs.saveJob({
    title: 'Barista',
    company: 'Blue Bottle',
    url: 'https://jobs.lever.co/bluebottle/old',
    source: 'lever',
    user_id: 1,
  });
  assert.equal(await jobs.deleteJob(removed.id, 1), true);
  const dismissed = await get<{ company: string | null; title: string | null }>(
    db,
    `SELECT company, title FROM dismissed_urls WHERE user_id = 1 AND url = ?`,
    ['https://jobs.lever.co/bluebottle/old']
  );
  assert.deepEqual(dismissed, { company: 'Blue Bottle', title: 'Barista' });

  const calls: Array<Record<string, string>> = [];
  const search = createSearchService(db, testConfig(), {
    googleJobsClient: trackingClient(
      () => ({
        status: 200,
          data: {
          jobs: [
            {
              title: 'Barista',
              companyName: 'Starbucks, Inc.',
              via: 'LinkedIn',
              relatedLinks: [{ link: 'https://www.linkedin.com/jobs/view/starbucks-new' }],
            },
            {
              title: 'Barista',
              companyName: 'Blue   Bottle',
              via: 'Indeed',
              relatedLinks: [{ link: 'https://www.indeed.com/viewjob?jk=blue-new' }],
            },
            {
              title: 'Barista',
              companyName: 'Peet’s Coffee',
              via: 'ZipRecruiter',
              relatedLinks: [{ link: 'https://www.ziprecruiter.com/peets-barista' }],
            },
          ],
        },
      }),
      calls
    ),
  });

  const result = await search.runForUser(1);
  const rows = await all<{ company: string; url: string; source: string }>(
    db,
    `SELECT company, url, source FROM jobs WHERE user_id = 1 ORDER BY id`
  );

  assert.equal(result.summaries[0].added, 1);
  assert.equal(result.summaries[0].alreadyHad, 2);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].company, 'Peet’s Coffee');
  assert.equal(rows[1].source, 'ziprecruiter');
  assert.equal(
    rows.some((row) => row.url === 'https://www.linkedin.com/jobs/view/starbucks-new'),
    false
  );
});

test('a failed Google Jobs response is that source’s error and spends the daily run', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, { titleTerms: ['Barista', 'Chef', 'Baker', 'Cook', 'Host'] });
  let calls = 0;
  const search = createSearchService(db, testConfig(), {
    googleJobsClient: {
      post: async () => {
        calls += 1;
        return { status: 401, data: { error: 'Invalid API key' } };
      },
    } as unknown as AxiosInstance,
  });

  const first = await search.runForUser(1);
  assert.equal(calls, 4);
  assert.equal(first.summaries.length, 1);
  assert.equal(first.summaries[0].errors, 1);
  assert.match(first.summaries[0].errorMessage ?? '', /Invalid API key/);
  assert.ok(first.notes.includes('Google Jobs searched the first 4 job titles.'));
  assert.ok(await profiles.getGoogleJobsAt(1));

  const second = await search.runForUser(1);
  assert.equal(calls, 4);
  assert.ok(second.notes.includes('Google Jobs skipped: already searched in the last 24 hours.'));
  assert.equal(second.summaries.length, 0);
});
