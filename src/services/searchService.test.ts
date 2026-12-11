import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import type { Config } from '../config';
import { setupDatabase } from '../db/database';
import { all, run } from '../db/query';
import { JobScraper, ScrapedJob } from '../scraper/types';
import { createJobService } from './jobService';
import { createProfileService } from './profileService';
import { SearchSourceSummary } from './queueService';
import { createSearchService, roleKey } from './searchService';

function testConfig(): Config {
  return {
    port: 0,
    dbPath: ':memory:',
    secretToken: '',
    openRouter: { apiKey: '', model: '', fitModel: '', endpoint: '' },
    fitDailyCap: 200,
    adzuna: { appId: '', appKey: '', country: 'us' },
    linkedin: { enabled: false },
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

function stubScraper(company: string, jobs: ScrapedJob[], fail?: string): JobScraper {
  return {
    name: `greenhouse:${company.toLowerCase()}`,
    company,
    scrape: async () => {
      if (fail) throw new Error(fail);
      return jobs;
    },
  };
}

function role(partial: Partial<ScrapedJob> & Pick<ScrapedJob, 'title' | 'url'>): ScrapedJob {
  return { company: 'Acme', ...partial };
}

function balances(summary: SearchSourceSummary): number {
  return (
    (summary.droppedTitle ?? 0) +
    (summary.droppedExcluded ?? 0) +
    (summary.droppedLocation ?? 0) +
    (summary.droppedRegion ?? 0) +
    summary.alreadyHad +
    (summary.dismissed ?? 0) +
    summary.added +
    (summary.overCap ?? 0) +
    (summary.saveErrors ?? 0)
  );
}

test('role keys ignore case, punctuation, and extra spaces', () => {
  assert.equal(roleKey('Starbucks, Inc.', 'Barista!'), roleKey('starbucks   inc', 'barista'));
  assert.equal(roleKey(null, 'Barista'), 'unknown|barista');
  assert.equal(roleKey('Acme', '   '), null);
});

test('a run without Adzuna keys skips that source and does not mention Google Jobs', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, { titleTerms: ['Marketing'] });
  const search = createSearchService(db, testConfig(), { scrapers: [] });

  const result = await search.runForUser(1);

  assert.equal(result.summaries.length, 0);
  assert.ok(
    result.notes.includes('Adzuna skipped: add ADZUNA_APP_ID and ADZUNA_APP_KEY to search beyond company boards.')
  );
  assert.equal(result.notes.some((note) => /google jobs|serper/i.test(note)), false);
  db.close();
});

test('every fetched role lands in one bucket, including near misses', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  const jobs = createJobService(db);
  await profiles.saveProfile(1, {
    titleTerms: ['Marketing'],
    excludeTerms: ['intern'],
    locations: ['remote'],
  });
  const kept = await jobs.saveJob({
    title: 'Marketing Coordinator',
    company: 'Acme',
    url: 'https://example.com/had',
    source: 'greenhouse',
    user_id: 1,
  });
  assert.ok(kept.id);
  const removed = await jobs.saveJob({
    title: 'Marketing Producer',
    company: 'Acme',
    url: 'https://example.com/gone',
    source: 'greenhouse',
    user_id: 1,
  });
  assert.equal(await jobs.deleteJob(removed.id, 1), true);

  const extras = Array.from({ length: 42 }, (_, index) =>
    role({
      title: `Marketing Associate ${index + 1}`,
      url: `https://example.com/new-${index + 1}`,
      location: 'Remote',
    })
  );
  const scraped: ScrapedJob[] = [
    role({ title: 'Engineer', url: 'https://example.com/engineer' }),
    role({ title: 'Marketing Intern', url: 'https://example.com/intern' }),
    role({ title: 'Marketing Manager', url: 'https://example.com/hybrid-sf', location: 'Hybrid - San Francisco' }),
    role({ title: 'Marketing Lead', url: 'https://example.com/hybrid', location: 'Hybrid' }),
    role({ title: 'Marketing Designer', url: 'https://example.com/distributed', location: 'Distributed; Hybrid' }),
    role({ title: 'Marketing Coordinator', url: 'https://example.com/coordinator-new', location: 'Remote' }),
    role({ title: 'Marketing Producer', url: 'https://example.com/producer-new', location: 'Remote' }),
    role({ title: 'Marketing Associate', url: '', location: 'Remote' }),
    ...extras,
  ];

  const search = createSearchService(db, testConfig(), { scrapers: [stubScraper('Cloudflare', scraped)] });
  const result = await search.runForUser(1);
  const summary = result.summaries[0];

  assert.equal(summary.fetched, scraped.length);
  assert.equal(balances(summary), summary.fetched);
  assert.equal(summary.droppedTitle, 1);
  assert.equal(summary.droppedExcluded, 1);
  assert.equal(summary.droppedLocation, 2);
  assert.equal(summary.alreadyHad, 1);
  assert.equal(summary.dismissed, 1);
  assert.equal(summary.saveErrors, 1);
  assert.equal(summary.added, 40);
  assert.equal(summary.overCap, 3);
  assert.deepEqual(summary.nearMisses, [
    { title: 'Marketing Intern', reason: 'excluded', detail: 'intern' },
    { title: 'Marketing Manager', reason: 'location', detail: 'Hybrid - San Francisco' },
    { title: 'Marketing Lead', reason: 'location', detail: 'Hybrid' },
  ]);
  const saved = await all<{ title: string; location: string | null }>(
    db,
    `SELECT title, location FROM jobs WHERE user_id = 1 AND url = ?`,
    ['https://example.com/distributed']
  );
  assert.equal(saved[0]?.title, 'Marketing Designer');
  assert.equal(saved[0]?.location, 'Distributed; Hybrid');
  db.close();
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

  const search = createSearchService(db, testConfig(), {
    scrapers: [
      stubScraper('Cafe', [
        role({ title: 'Barista', company: 'Starbucks, Inc.', url: 'https://example.com/starbucks-new' }),
        role({ title: 'Barista', company: 'Blue   Bottle', url: 'https://example.com/blue-new' }),
        role({ title: 'Barista', company: 'Peet’s Coffee', url: 'https://example.com/peets' }),
      ]),
    ],
  });

  const result = await search.runForUser(1);
  const rows = await all<{ company: string; url: string }>(
    db,
    `SELECT company, url FROM jobs WHERE user_id = 1 ORDER BY id`
  );

  assert.equal(result.summaries[0].added, 1);
  assert.equal(result.summaries[0].alreadyHad, 1);
  assert.equal(result.summaries[0].dismissed, 1);
  assert.equal(balances(result.summaries[0]), result.summaries[0].fetched);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].company, 'Peet’s Coffee');
  db.close();
});

test('a failed board is that source’s error and the next board still runs', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, { titleTerms: ['Marketing'] });
  const steps: string[] = [];
  const search = createSearchService(db, testConfig(), {
    scrapers: [
      stubScraper('Vercel', [], 'Greenhouse API (nope) failed with status 404'),
      stubScraper('Cloudflare', [role({ title: 'Marketing Manager', url: 'https://example.com/ok', location: 'Remote' })]),
    ],
  });

  const result = await search.runForUser(1, {
    onProgress: (progress) => {
      steps.push(`${progress.step}:${progress.source}:${progress.index}/${progress.total}`);
    },
  });

  assert.equal(result.summaries[0].errors, 1);
  assert.equal(result.summaries[0].fetched, 0);
  assert.match(result.summaries[0].errorMessage ?? '', /status 404/);
  assert.equal(balances(result.summaries[0]), 0);
  assert.equal(result.summaries[1].added, 1);
  assert.deepEqual(steps, [
    'fetching:Vercel:1/2',
    'fetching:Cloudflare:2/2',
    'matching:Cloudflare:2/2',
    'saving:Cloudflare:2/2',
  ]);
  db.close();
});

test('remote boards wait out their interval and unchecked ones stay out of the run', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, {
    titleTerms: ['Marketing'],
    remoteBoards: { remotive: true, remoteok: false, himalayas: false },
  });
  const now = Date.parse('2026-12-10T12:00:00.000Z');
  await profiles.markSourceChecked(1, 'remotive', new Date(now - 3 * 60 * 60 * 1000).toISOString());
  let calls = 0;
  const search = createSearchService(db, testConfig(), {
    scrapers: [],
    now: () => now,
    remoteScrapers: {
      remotive: {
        name: 'remotive',
        company: 'Remotive',
        scrape: async () => {
          calls += 1;
          return [role({ title: 'Marketing Manager', url: 'https://remotive.com/remote-jobs/example', location: 'Remote', source: 'remotive' })];
        },
      },
      remoteok: {
        name: 'remoteok',
        company: 'RemoteOK',
        scrape: async () => {
          calls += 1;
          return [];
        },
      },
    },
  });

  const skipped = await search.runForUser(1);
  assert.equal(calls, 0);
  assert.equal(skipped.summaries.some((item) => item.source === 'remotive'), false);
  assert.equal(skipped.notes.includes('Remotive checked 3 hours ago; next check in 9 hours'), true);
  assert.equal(skipped.notes.some((note) => /RemoteOK|Himalayas/.test(note)), false);

  await profiles.markSourceChecked(1, 'remotive', new Date(now - 13 * 60 * 60 * 1000).toISOString());
  const due = await search.runForUser(1);
  assert.equal(calls, 1);
  assert.equal(due.summaries.some((item) => item.company === 'Remotive' && item.added === 1), true);
  assert.equal(await profiles.getSourceCheckedAt(1, 'remotive'), new Date(now).toISOString());
  db.close();
});

test('a failed remote board leaves source_checks empty and retries on the next run', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  await profiles.saveProfile(1, {
    titleTerms: ['Marketing'],
    remoteBoards: { remotive: true, remoteok: false, himalayas: false },
  });
  const now = Date.parse('2026-12-10T12:00:00.000Z');
  let calls = 0;
  const search = createSearchService(db, testConfig(), {
    scrapers: [],
    now: () => now,
    remoteScrapers: {
      remotive: {
        name: 'remotive',
        company: 'Remotive',
        scrape: async () => {
          calls += 1;
          throw new Error('Remotive API failed with status 503');
        },
      },
    },
  });

  const failed = await search.runForUser(1);
  assert.equal(calls, 1);
  assert.equal(failed.summaries[0]?.errors, 1);
  assert.equal(await profiles.getSourceCheckedAt(1, 'remotive'), null);

  const retry = await search.runForUser(1);
  assert.equal(calls, 2);
  assert.equal(retry.summaries[0]?.errors, 1);
  db.close();
});
