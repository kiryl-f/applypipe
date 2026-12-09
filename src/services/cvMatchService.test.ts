import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { run } from '../db/query';
import { encodeVector, l2normalize } from '../embeddings/vectors';
import { createCvMatchService } from './cvMatchService';
import { createJobService } from './jobService';

const MODEL = 'configured-model';

function unit(x: number, y: number, z = 0): Float32Array {
  return l2normalize(Float32Array.of(x, y, z));
}

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('other', 'x')`);
  return db;
}

async function addChunk(
  db: sqlite3.Database,
  input: { userId: number; index: number; heading: string; text: string; vector?: Float32Array; model?: string }
): Promise<void> {
  await run(db, `INSERT INTO resume_chunks (user_id, idx, heading, text) VALUES (?, ?, ?, ?)`, [
    input.userId,
    input.index,
    input.heading,
    input.text,
  ]);
  if (!input.vector) return;
  const vector = input.vector;
  await run(
    db,
    `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
     VALUES ('resume', ?, ?, ?, ?, 'hash', ?, datetime('now'))`,
    [input.index, input.userId, input.model ?? MODEL, vector.length, encodeVector(vector)]
  );
}

async function addRole(
  db: sqlite3.Database,
  input: {
    title: string;
    userId?: number;
    postedAt: string;
    vector?: Float32Array;
    model?: string;
    status?: string;
  }
): Promise<number> {
  const jobs = createJobService(db);
  const saved = await jobs.saveJob({
    title: input.title,
    company: 'Northwind',
    url: `https://example.test/${input.userId ?? 1}/${encodeURIComponent(input.title)}`,
    description: input.title,
    location: 'Remote',
    status: input.status === 'passed' ? 'passed' : 'new',
    user_id: input.userId ?? 1,
  });
  await run(db, `UPDATE jobs SET posted_at = ?, created_at = ? WHERE id = ?`, [
    input.postedAt,
    input.postedAt,
    saved.id,
  ]);
  if (input.vector) {
    const vector = input.vector;
    await run(
      db,
      `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
       VALUES ('job', ?, ?, ?, ?, 'hash', ?, datetime('now'))`,
      [saved.id, input.userId ?? 1, input.model ?? MODEL, vector.length, encodeVector(vector)]
    );
  }
  return saved.id;
}

test('scores use the configured model, ignore other users, and skip roles without vectors', async () => {
  const db = await openDb();
  const along = unit(1, 0);
  const across = unit(0, 1);
  await addChunk(db, {
    userId: 1,
    index: 0,
    heading: 'EXPERIENCE',
    text: 'EXPERIENCE — Built the checkout in React.',
    vector: along,
  });
  await addChunk(db, {
    userId: 2,
    index: 0,
    heading: 'DATA',
    text: 'DATA — Tuned the warehouse.',
    vector: across,
  });
  const role = await addRole(db, { title: 'Frontend', postedAt: '2024-06-01', vector: across });
  await addRole(db, { title: 'Waiting', postedAt: '2024-06-02' });
  await run(
    db,
    `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
     VALUES ('job', ?, 1, 'other-model', ?, 'hash', ?, datetime('now'))`,
    [role, along.length, encodeVector(along)]
  );

  const cv = createCvMatchService(db, { model: MODEL, enabled: true });
  const scores = await cv.scoreRoles(1, [role, 999]);
  assert.equal(scores.size, 1);
  const match = scores.get(role);
  assert.ok(match);
  assert.ok(Math.abs(match.score) < 1e-5);

  const waiting = await addRole(db, { title: 'No vector', postedAt: '2024-06-03' });
  const again = await cv.scoreRoles(1, [role, waiting]);
  assert.equal(again.has(waiting), false);
  assert.equal(again.has(role), true);
});

test('cv match state moves from no CV to building to ready, and stays off when disabled', async () => {
  const db = await openDb();
  const cv = createCvMatchService(db, { model: MODEL, enabled: true });
  assert.equal((await cv.cvMatchState(1)).state, 'no-cv');

  await addChunk(db, {
    userId: 1,
    index: 0,
    heading: 'EXPERIENCE',
    text: 'EXPERIENCE — Built the checkout in React.',
  });
  await addChunk(db, {
    userId: 1,
    index: 1,
    heading: 'DATA',
    text: 'DATA — Wrote SQL for the funnel.',
  });
  const building = await cv.cvMatchState(1);
  assert.equal(building.state, 'building');

  const vector = unit(1, 0);
  await run(
    db,
    `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
     VALUES ('resume', 0, 1, ?, ?, 'hash', ?, datetime('now'))`,
    [MODEL, vector.length, encodeVector(vector)]
  );
  assert.equal((await cv.cvMatchState(1)).state, 'building');

  await run(
    db,
    `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
     VALUES ('resume', 1, 1, ?, ?, 'hash', ?, datetime('now'))`,
    [MODEL, vector.length, encodeVector(vector)]
  );
  const role = await addRole(db, { title: 'Frontend', postedAt: '2024-06-01', vector });
  await addRole(db, { title: 'Still waiting', postedAt: '2024-06-02' });
  const ready = await cv.cvMatchState(1);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.embedded, 1);
  assert.equal(ready.total, 2);
  assert.equal(ready.model, MODEL);

  const detail = await cv.matchForRole(1, role);
  assert.ok(detail);
  assert.equal(detail.chunks[0].heading, 'EXPERIENCE');
  assert.match(detail.chunks[0].text, /checkout/);

  const off = createCvMatchService(db, { model: MODEL, enabled: false });
  assert.equal((await off.cvMatchState(1)).state, 'off');
});

test('sort=cv orders the full filtered set before the cap', async () => {
  const db = await openDb();
  const chunk = unit(1, 0);
  await addChunk(db, {
    userId: 1,
    index: 0,
    heading: 'DATA',
    text: 'DATA — Wrote SQL for the funnel.',
    vector: chunk,
  });
  const weak = await addRole(db, { title: 'Newest weak', postedAt: '2024-06-04', vector: unit(0.2, 1) });
  const mid = await addRole(db, { title: 'Middle', postedAt: '2024-06-03', vector: unit(1, 1) });
  const unscored = await addRole(db, { title: 'Newest unscored', postedAt: '2024-06-05' });
  const best = await addRole(db, { title: 'Oldest best', postedAt: '2024-01-01', vector: unit(4, 0.1) });
  const passed = await addRole(db, {
    title: 'Passed perfect',
    postedAt: '2024-07-01',
    vector: chunk,
    status: 'passed',
  });

  const jobs = createJobService(db);
  const cv = createCvMatchService(db, { model: MODEL, enabled: true });
  let scoredIds = 0;
  const list = await jobs.listJobs({ userId: 1, status: 'new' }, undefined, {
    cap: 2,
    cvSort: async (ids) => {
      scoredIds = ids.length;
      return cv.previews(1, ids);
    },
  });

  assert.ok(scoredIds > 2);
  assert.equal(list.jobs.length, 2);
  assert.equal(list.jobs[0].id, best);
  assert.equal(list.jobs[1].id, mid);
  assert.equal(list.jobs.some((job) => job.id === weak || job.id === unscored || job.id === passed), false);
  assert.equal(list.jobs[0].cvMatch?.chunk.heading, 'DATA');
  assert.ok((list.jobs[0].cvMatch?.score ?? 0) > (list.jobs[1].cvMatch?.score ?? 0));

  const wider = await jobs.listJobs({ userId: 1, status: 'new' }, undefined, {
    cap: 4,
    cvSort: (ids) => cv.previews(1, ids),
  });
  assert.deepEqual(
    wider.jobs.map((job) => job.id),
    [best, mid, weak, unscored]
  );
  assert.equal(wider.jobs[3].cvMatch, null);

  const fitOrder = await jobs.listJobs({ userId: 1, status: 'new' }, undefined, { cap: 2 });
  assert.deepEqual(
    fitOrder.jobs.map((job) => job.id),
    [unscored, weak]
  );
  assert.equal(fitOrder.jobs[0].cvMatch, undefined);
});
