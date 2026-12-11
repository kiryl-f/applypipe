import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { run } from '../db/query';
import { createQueueService } from './queueService';

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  return db;
}

test('fit checks are leased only when no other work is waiting', async () => {
  const db = await openDb();
  const queue = createQueueService(db);

  for (let jobId = 1; jobId <= 20; jobId += 1) {
    await queue.enqueue({ type: 'fit_check', userId: 1, jobId }, 1);
  }
  await queue.enqueue({ type: 'profile_suggest', userId: 1 }, 1);
  const letter = await queue.enqueue({ type: 'cover_letter', userId: 1, jobId: 99 }, 1);

  const first = await queue.leaseNextJob('worker');
  assert.ok(first);
  assert.equal(JSON.parse(first.job_data).type, 'cover_letter');
  assert.equal(first.id, letter.queueId);

  await queue.completeJob(first.id);
  const second = await queue.leaseNextJob('worker');
  assert.equal(JSON.parse(second!.job_data).type, 'fit_check');
  db.close();
});

test('a fit completion does not replace the last search', async () => {
  const db = await openDb();
  const queue = createQueueService(db);
  const search = await queue.enqueue({ type: 'search', userId: 1 }, 1);
  await queue.completeJob(search.queueId, {
    summaries: [{ source: 'lever:spotify', company: 'Spotify', fetched: 2, matched: 1, added: 1, alreadyHad: 0, errors: 0, errorMessage: null }],
    notes: ['kept'],
  });

  const fit = await queue.enqueue({ type: 'fit_check', userId: 1, jobId: 4 }, 1);
  await queue.completeJob(fit.queueId);

  const summary = await queue.getQueueSummary(1);
  assert.equal(summary.lastSearch?.notes[0], 'kept');
  assert.equal(summary.lastSearch?.summaries[0].company, 'Spotify');
  assert.equal(summary.searchProgress, null);
  db.close();
});

test('a running search reports progress without replacing the last result', async () => {
  const db = await openDb();
  const queue = createQueueService(db);
  const previous = await queue.enqueue({ type: 'search', userId: 1 }, 1);
  await queue.completeJob(previous.queueId, {
    summaries: [{ source: 'greenhouse:vercel', company: 'Vercel', fetched: 1, matched: 1, added: 1, alreadyHad: 0, errors: 0, errorMessage: null }],
    notes: [],
    locations: ['remote'],
  });

  const current = await queue.enqueue({ type: 'search', userId: 1 }, 1);
  const leased = await queue.leaseNextJob('worker');
  assert.equal(leased?.id, current.queueId);
  await queue.recordProgress(current.queueId, {
    step: 'fetching',
    source: 'Cloudflare',
    index: 1,
    total: 2,
    summaries: [],
    locations: ['remote'],
  });

  const running = await queue.getQueueSummary(1);
  assert.equal(running.lastSearch?.summaries[0].company, 'Vercel');
  assert.equal(running.searchProgress?.source, 'Cloudflare');
  assert.equal(running.searchProgress?.index, 1);
  assert.equal(running.searchProgress?.total, 2);
  assert.equal(running.searchProgress?.step, 'fetching');

  await queue.completeJob(current.queueId, {
    summaries: [{ source: 'greenhouse:cloudflare', company: 'Cloudflare', fetched: 3, matched: 1, added: 1, alreadyHad: 0, droppedTitle: 2, droppedExcluded: 0, droppedLocation: 0, droppedRegion: 0, dismissed: 0, overCap: 0, saveErrors: 0, errors: 0, errorMessage: null, nearMisses: [] }],
    notes: ['Adzuna skipped: add ADZUNA_APP_ID and ADZUNA_APP_KEY to search beyond company boards.'],
    locations: ['remote'],
  });
  const done = await queue.getQueueSummary(1);
  assert.equal(done.searchProgress, null);
  assert.equal(done.lastSearch?.summaries[0].company, 'Cloudflare');
  assert.equal(done.lastSearch?.summaries[0].droppedTitle, 2);
  db.close();
});
