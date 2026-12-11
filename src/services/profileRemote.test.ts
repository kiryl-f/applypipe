import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { run } from '../db/query';
import { createProfileService } from './profileService';

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  return db;
}

test('remote boards default on and round-trip with the profile', async () => {
  const db = await openDb();
  const profiles = createProfileService(db);
  const fresh = await profiles.getProfile(1);
  assert.deepEqual(fresh.remoteBoards, { remotive: true, remoteok: true, himalayas: true });

  await profiles.saveProfile(1, { titleTerms: ['Engineer'] });
  const kept = await profiles.getProfile(1);
  assert.deepEqual(kept.remoteBoards, { remotive: true, remoteok: true, himalayas: true });

  await profiles.saveProfile(1, { remoteBoards: { remotive: false, remoteok: true, himalayas: false } });
  const saved = await profiles.getProfile(1);
  assert.deepEqual(saved.remoteBoards, { remotive: false, remoteok: true, himalayas: false });
  assert.deepEqual(saved.titleTerms, ['Engineer']);
  db.close();
});
