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
  db.close();
});
