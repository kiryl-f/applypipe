import assert from 'node:assert/strict';
import test from 'node:test';
import sqlite3 from 'sqlite3';
import { setupDatabase } from '../db/database';
import { all, get, run } from '../db/query';
import { EmbeddingProvider } from '../embeddings/provider';
import { encodeVector, l2normalize } from '../embeddings/vectors';
import { createJobService } from './jobService';
import { createEmbeddingService, roleText } from './embeddingService';

function vectorFor(text: string): Float32Array {
  const title = text.split('\n')[0];
  if (title.startsWith('Frontend')) return Float32Array.of(1, 0, 0);
  if (title.startsWith('UI')) return Float32Array.of(0.8, 0.2, 0);
  if (title.startsWith('Data')) return Float32Array.of(0, 1, 0);
  if (text.includes('storefront')) return Float32Array.of(0, 0, 1);
  if (text.includes('warehouse')) return Float32Array.of(0, 1, 1);
  return Float32Array.of(1, 1, 1);
}

function createFakeProvider(model = 'fake-model'): EmbeddingProvider & { batches: string[][] } {
  const batches: string[][] = [];
  let dim = 0;
  return {
    model,
    batches,
    get dim() {
      return dim;
    },
    async embed(texts: string[]) {
      batches.push([...texts]);
      const vectors = texts.map((text) => l2normalize(vectorFor(text)));
      dim = vectors[0]?.length ?? dim;
      return vectors;
    },
  };
}

async function openDb(): Promise<sqlite3.Database> {
  const db = setupDatabase(':memory:');
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('tester', 'x')`);
  await run(db, `INSERT INTO users (username, password_hash) VALUES ('other', 'x')`);
  return db;
}

async function saveRole(
  db: sqlite3.Database,
  input: { title: string; company: string; userId: number; description: string }
): Promise<number> {
  const jobs = createJobService(db);
  const saved = await jobs.saveJob({
    title: input.title,
    company: input.company,
    url: `https://example.test/${input.userId}/${encodeURIComponent(input.title)}`,
    description: input.description,
    location: 'Remote',
    user_id: input.userId,
  });
  return saved.id;
}

test('stale detection follows text and model changes', async () => {
  const db = await openDb();
  const provider = createFakeProvider();
  const embeddings = createEmbeddingService(db, provider, { dailyCap: 100 });
  const frontend = await saveRole(db, { title: 'Frontend Engineer', company: 'Northwind', userId: 1, description: 'React' });
  const data = await saveRole(db, { title: 'Data Engineer', company: 'Contoso', userId: 1, description: 'Warehouses' });

  assert.deepEqual((await embeddings.listStale(10)).map((item) => item.refId), [frontend, data]);
  assert.equal(await embeddings.embedStale(10), 2);
  assert.equal((await embeddings.listStale(10)).length, 0);

  await run(db, `UPDATE jobs SET description = ? WHERE id = ?`, ['React design systems', frontend]);
  const stale = await embeddings.listStale(10);
  assert.deepEqual(stale.map((item) => item.refId), [frontend]);
  assert.equal(
    stale[0].text,
    roleText({ title: 'Frontend Engineer', company: 'Northwind', location: 'Remote', description: 'React design systems' })
  );

  const other = createEmbeddingService(db, createFakeProvider('other-model'), { dailyCap: 100 });
  assert.deepEqual((await other.listStale(10)).map((item) => item.refId), [frontend, data]);
});

test('syncResume replaces chunks and drops embeddings for chunks that no longer exist', async () => {
  const db = await openDb();
  const provider = createFakeProvider();
  const embeddings = createEmbeddingService(db, provider, { dailyCap: 100 });
  const first = [
    'EXPERIENCE',
    '',
    '- Built the payments service that reconciled nightly refunds for the whole ledger.',
    '- Tuned Postgres indexes so the monthly close finished before breakfast each time.',
  ].join('\n');
  await run(db, `INSERT INTO profiles (user_id, resume) VALUES (1, ?)`, [first]);
  await embeddings.syncResume(1);
  assert.equal(await embeddings.embedStale(10), 2);
  await embeddings.syncResume(1);
  assert.equal((await embeddings.listStale(10)).length, 0);

  const next = 'EDUCATION\n\nStudied computer science at River College and graduated after four project-heavy years.';
  await run(db, `UPDATE profiles SET resume = ? WHERE user_id = 1`, [next]);
  await embeddings.syncResume(1);
  const chunks = await all<{ idx: number; heading: string | null; text: string }>(
    db,
    `SELECT idx, heading, text FROM resume_chunks WHERE user_id = 1 ORDER BY idx`
  );
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].heading, 'EDUCATION');
  const vectors = await all<{ ref_id: number }>(
    db,
    `SELECT ref_id FROM embeddings WHERE kind = 'resume' AND user_id = 1`
  );
  assert.deepEqual(vectors.map((row) => row.ref_id), [0]);
  assert.equal((await embeddings.listStale(10)).length, 1);
});

test('similarJobs ranks the same user and leaves out the role itself', async () => {
  const db = await openDb();
  const provider = createFakeProvider();
  const embeddings = createEmbeddingService(db, provider, { dailyCap: 100 });
  const frontend = await saveRole(db, { title: 'Frontend Engineer', company: 'Northwind', userId: 1, description: 'React' });
  const ui = await saveRole(db, { title: 'UI Engineer', company: 'Contoso', userId: 1, description: 'Components' });
  const data = await saveRole(db, { title: 'Data Engineer', company: 'Fabrikam', userId: 1, description: 'SQL' });
  const twin = await saveRole(db, { title: 'Frontend Twin', company: 'Other', userId: 2, description: 'React' });
  await embeddings.embedStale(10);

  const ranked = await embeddings.similarJobs(frontend, 5);
  assert.equal(ranked.state, 'ok');
  if (ranked.state !== 'ok') return;
  assert.deepEqual(ranked.matches.map((match) => match.id), [ui, data]);
  assert.equal(ranked.matches.some((match) => match.id === frontend || match.id === twin), false);
  assert.ok(ranked.matches[0].score > ranked.matches[1].score);
  assert.equal(ranked.matches[0].title, 'UI Engineer');
  assert.equal(ranked.matches[0].company, 'Contoso');

  const closest = await embeddings.similarJobs(frontend, 1);
  assert.equal(closest.state, 'ok');
  if (closest.state === 'ok') assert.equal(closest.matches.length, 1);

  const missing = await embeddings.similarJobs(9999, 5);
  assert.equal(missing.state, 'missing-job');
});

test('nearestChunks stays inside one user', async () => {
  const db = await openDb();
  const provider = createFakeProvider();
  const embeddings = createEmbeddingService(db, provider, { dailyCap: 100 });
  await run(db, `INSERT INTO profiles (user_id, resume) VALUES (1, ?)`, [
    'EXPERIENCE\n\n- Built GraphQL APIs for the storefront that served the catalog every day of the week.',
  ]);
  await run(db, `INSERT INTO profiles (user_id, resume) VALUES (2, ?)`, [
    'EXPERIENCE\n\n- Built GraphQL APIs for the warehouse that tracked inventory every day of the week.',
  ]);
  await embeddings.syncResume(1);
  await embeddings.syncResume(2);
  await embeddings.embedStale(10);

  const mine = await embeddings.nearestChunks(1, 'GraphQL for the storefront', 3);
  assert.equal(mine.state, 'ok');
  if (mine.state !== 'ok') return;
  assert.equal(mine.matches.length, 1);
  assert.match(mine.matches[0].text, /storefront/);
  assert.equal(mine.matches[0].heading, 'EXPERIENCE');

  const off = createEmbeddingService(db, null, { model: 'fake-model' });
  assert.equal((await off.nearestChunks(1, 'GraphQL', 3)).state, 'off');
});

test('the daily cap counts rows written today and stops a repeat loop', async () => {
  const db = await openDb();
  const provider = createFakeProvider();
  const embeddings = createEmbeddingService(db, provider, { dailyCap: 1 });
  const mine = await saveRole(db, { title: 'Frontend Engineer', company: 'Northwind', userId: 1, description: 'React' });
  const other = await saveRole(db, { title: 'Data Engineer', company: 'Contoso', userId: 2, description: 'SQL' });
  await run(
    db,
    `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
     VALUES ('job', ?, 1, 'fake-model', 3, 'stale', ?, datetime('now'))`,
    [mine, encodeVector(l2normalize(Float32Array.of(1, 0, 0)))]
  );

  assert.equal(await embeddings.embedStale(10), 1);
  assert.deepEqual(provider.batches.map((batch) => batch.length), [1]);
  const embedded = await get<{ user_id: number }>(
    db,
    `SELECT user_id FROM embeddings WHERE ref_id = ? AND hash != 'stale'`,
    [other]
  );
  assert.equal(embedded?.user_id, 2);
  assert.equal(await embeddings.embedStale(10), 0);

  const fresh = createEmbeddingService(db, createFakeProvider(), { dailyCap: 1 });
  await run(db, `UPDATE embeddings SET created_at = datetime('now', '-2 days') WHERE user_id = 1`);
  assert.equal(await fresh.embedStale(10), 1);

  await run(db, `DELETE FROM embeddings`);
  await run(db, `DELETE FROM jobs`);
  const looping = createFakeProvider();
  const loop = createEmbeddingService(db, looping, { dailyCap: 4 });
  await saveRole(db, { title: 'UI Engineer', company: 'A', userId: 1, description: 'Components' });
  await saveRole(db, { title: 'Data Analyst', company: 'B', userId: 1, description: 'Dashboards' });
  assert.equal(await loop.embedStale(10), 2);
  await run(db, `UPDATE embeddings SET hash = 'again'`);
  assert.equal(await loop.embedStale(10), 2);
  assert.equal(await loop.embedStale(10), 0);
  assert.equal(looping.batches.length, 2);
  const stored = await get<{ count: number }>(db, `SELECT COUNT(*) AS count FROM embeddings`);
  assert.equal(stored?.count, 2);
});

test('deleting a role removes its embedding and leaves other vectors', async () => {
  const db = await openDb();
  const embeddings = createEmbeddingService(db, createFakeProvider(), { dailyCap: 100 });
  const jobs = createJobService(db);
  const frontend = await saveRole(db, {
    title: 'Frontend Engineer',
    company: 'Northwind',
    userId: 1,
    description: 'React',
  });
  const data = await saveRole(db, {
    title: 'Data Engineer',
    company: 'Contoso',
    userId: 1,
    description: 'SQL',
  });
  await embeddings.embedStale(10);
  await run(
    db,
    `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
     VALUES ('resume', ?, 1, 'fake-model', 3, 'chunk', ?, datetime('now'))`,
    [frontend, encodeVector(l2normalize(Float32Array.of(0, 0, 1)))]
  );

  assert.equal(await jobs.deleteJob(frontend, 1), true);

  const rows = await all<{ kind: string; ref_id: number }>(
    db,
    `SELECT kind, ref_id FROM embeddings ORDER BY kind, ref_id`
  );
  assert.deepEqual(rows, [
    { kind: 'job', ref_id: data },
    { kind: 'resume', ref_id: frontend },
  ]);
});
