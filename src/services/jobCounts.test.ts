import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { run } from '../db/query';
import { createJobService } from './jobService';

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  return db;
}

test('status counts ignore the search box and other list filters', async () => {
  const db = await openDb();
  const jobs = createJobService(db);
  await jobs.saveJob({ title: 'Frontend Engineer', url: 'https://example.test/a', status: 'new', company: 'Acme', user_id: 1 });
  await jobs.saveJob({ title: 'Backend Engineer', url: 'https://example.test/b', status: 'new', company: 'Other', user_id: 1 });
  await jobs.saveJob({ title: 'Saved role', url: 'https://example.test/c', status: 'saved', user_id: 1 });
  await jobs.saveJob({ title: 'Applied role', url: 'https://example.test/d', status: 'applied', user_id: 1 });
  await jobs.saveJob({ title: 'Passed role', url: 'https://example.test/e', status: 'passed', user_id: 1 });
  await jobs.saveJob({ title: 'Someone else', url: 'https://example.test/f', status: 'new', user_id: 2 });

  const filtered = await jobs.listJobs({ userId: 1, query: 'frontend', status: 'new', company: 'Acme' });
  assert.equal(filtered.jobs.length, 1);
  assert.equal(filtered.matched, 1);
  assert.deepEqual(filtered.counts, { new: 2, saved: 1, applied: 1, passed: 1 });
});
