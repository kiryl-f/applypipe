import sqlite3 from 'sqlite3';
import { all, get, run } from '../db/query';
import { chunkResume } from '../embeddings/chunkResume';
import { contentHash } from '../embeddings/contentHash';
import { EmbeddingProvider } from '../embeddings/provider';
import { decodeVector, encodeVector, l2normalize, topK } from '../embeddings/vectors';

export interface StaleItem {
  kind: 'job' | 'resume';
  refId: number;
  userId: number;
  text: string;
}

export interface ScoredJob {
  id: number;
  title: string;
  company: string | null;
  score: number;
}

export interface ScoredChunk {
  index: number;
  heading: string | null;
  text: string;
  score: number;
}

export type SimilarJobsResult =
  | { state: 'missing-job' }
  | { state: 'not-embedded' }
  | { state: 'ok'; matches: ScoredJob[] };

export type NearestChunksResult =
  | { state: 'off' }
  | { state: 'not-embedded' }
  | { state: 'ok'; matches: ScoredChunk[] };

export interface EmbeddingService {
  syncResume(userId: number): Promise<void>;
  listStale(limit: number): Promise<StaleItem[]>;
  embedStale(limit: number): Promise<number>;
  similarJobs(jobId: number, k: number): Promise<SimilarJobsResult>;
  nearestChunks(userId: number, text: string, k: number): Promise<NearestChunksResult>;
  listChunkUserIds(): Promise<number[]>;
}

export function roleText(job: {
  title: string;
  company?: string | null;
  location?: string | null;
  description?: string | null;
}): string {
  return `${job.title}\n${job.company ?? ''}\n${job.location ?? ''}\n\n${job.description ?? ''}`;
}

interface JobStaleRow {
  id: number;
  user_id: number;
  title: string;
  company: string | null;
  location: string | null;
  description: string | null;
  hash: string | null;
}

interface ChunkStaleRow {
  user_id: number;
  idx: number;
  heading: string | null;
  text: string;
  hash: string | null;
}

interface StoredChunk {
  idx: number;
  heading: string | null;
  text: string;
}

interface VectorRow {
  ref_id: number;
  vector: Buffer | Uint8Array;
  title?: string;
  company?: string | null;
  heading?: string | null;
  text?: string;
}

function asBuffer(value: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}

function dayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function createEmbeddingService(
  db: sqlite3.Database,
  provider: EmbeddingProvider | null,
  options: { model?: string; dailyCap?: number } = {}
): EmbeddingService {
  const dailyCap = options.dailyCap ?? 1000;
  const sentToday = new Map<number, { day: string; count: number }>();

  function model(): string {
    return provider?.model || options.model || '';
  }

  function sentCount(userId: number): number {
    const entry = sentToday.get(userId);
    if (!entry || entry.day !== dayKey()) return 0;
    return entry.count;
  }

  function addSent(userId: number, count: number): void {
    const day = dayKey();
    const entry = sentToday.get(userId);
    const soFar = entry && entry.day === day ? entry.count : 0;
    sentToday.set(userId, { day, count: soFar + count });
  }

  async function countRecent(userId: number): Promise<number> {
    const row = await get<{ count: number }>(
      db,
      `SELECT COUNT(*) AS count FROM embeddings
       WHERE user_id = ? AND created_at >= datetime('now', '-1 day')`,
      [userId]
    );
    return row?.count ?? 0;
  }

  async function collectStale(): Promise<StaleItem[]> {
    const currentModel = model();
    const jobs = await all<JobStaleRow>(
      db,
      `SELECT j.id, j.user_id, j.title, j.company, j.location, j.description, e.hash AS hash
       FROM jobs j
       LEFT JOIN embeddings e
         ON e.kind = 'job' AND e.ref_id = j.id AND e.user_id = j.user_id AND e.model = ?
       WHERE j.user_id IS NOT NULL
       ORDER BY j.id`,
      [currentModel]
    );
    const stale: StaleItem[] = [];
    for (const job of jobs) {
      const text = roleText(job);
      if (job.hash !== contentHash(currentModel, text)) {
        stale.push({ kind: 'job', refId: job.id, userId: job.user_id, text });
      }
    }

    const chunks = await all<ChunkStaleRow>(
      db,
      `SELECT c.user_id, c.idx, c.heading, c.text, e.hash AS hash
       FROM resume_chunks c
       LEFT JOIN embeddings e
         ON e.kind = 'resume' AND e.ref_id = c.idx AND e.user_id = c.user_id AND e.model = ?
       ORDER BY c.user_id, c.idx`,
      [currentModel]
    );
    for (const chunk of chunks) {
      if (chunk.hash !== contentHash(currentModel, chunk.text)) {
        stale.push({ kind: 'resume', refId: chunk.idx, userId: chunk.user_id, text: chunk.text });
      }
    }
    return stale;
  }

  async function loadResume(userId: number): Promise<string> {
    const row = await get<{ resume: string }>(db, `SELECT resume FROM profiles WHERE user_id = ?`, [userId]);
    return row?.resume ?? '';
  }

  return {
    async listChunkUserIds(): Promise<number[]> {
      const rows = await all<{ user_id: number }>(
        db,
        `SELECT DISTINCT user_id FROM resume_chunks ORDER BY user_id`
      );
      return rows.map((row) => row.user_id);
    },

    async syncResume(userId: number): Promise<void> {
      const chunks = chunkResume(await loadResume(userId));
      const existing = await all<StoredChunk>(
        db,
        `SELECT idx, heading, text FROM resume_chunks WHERE user_id = ? ORDER BY idx`,
        [userId]
      );
      const same =
        existing.length === chunks.length &&
        existing.every(
          (row, index) =>
            row.idx === chunks[index].index &&
            (row.heading ?? null) === chunks[index].heading &&
            row.text === chunks[index].text
        );
      if (same) return;

      await run(db, 'BEGIN');
      try {
        await run(db, `DELETE FROM resume_chunks WHERE user_id = ?`, [userId]);
        for (const chunk of chunks) {
          await run(
            db,
            `INSERT INTO resume_chunks (user_id, idx, heading, text) VALUES (?, ?, ?, ?)`,
            [userId, chunk.index, chunk.heading, chunk.text]
          );
        }
        await run(
          db,
          `DELETE FROM embeddings
           WHERE kind = 'resume' AND user_id = ?
             AND ref_id NOT IN (SELECT idx FROM resume_chunks WHERE user_id = ?)`,
          [userId, userId]
        );
        await run(db, 'COMMIT');
      } catch (err) {
        await run(db, 'ROLLBACK');
        throw err;
      }
    },

    async listStale(limit: number): Promise<StaleItem[]> {
      if (limit <= 0) return [];
      return (await collectStale()).slice(0, limit);
    },

    async embedStale(limit: number): Promise<number> {
      if (!provider || limit <= 0) return 0;
      const stale = await collectStale();
      const budget = new Map<number, number>();
      const batch: StaleItem[] = [];
      for (const item of stale) {
        if (batch.length >= limit) break;
        if (!budget.has(item.userId)) {
          const recent = await countRecent(item.userId);
          budget.set(item.userId, dailyCap - Math.max(recent, sentCount(item.userId)));
        }
        const left = budget.get(item.userId) ?? 0;
        if (left <= 0) continue;
        budget.set(item.userId, left - 1);
        batch.push(item);
      }
      if (batch.length === 0) return 0;

      const vectors = await provider.embed(batch.map((item) => item.text));
      if (vectors.length !== batch.length) throw new Error('Embedding provider returned an unexpected count');
      const currentModel = model();
      const counts = new Map<number, number>();
      for (const item of batch) counts.set(item.userId, (counts.get(item.userId) ?? 0) + 1);
      for (const [userId, count] of counts) addSent(userId, count);

      await run(db, 'BEGIN');
      try {
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          const vector = l2normalize(vectors[i]);
          await run(
            db,
            `INSERT INTO embeddings (kind, ref_id, user_id, model, dim, hash, vector, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(kind, ref_id, user_id, model) DO UPDATE SET
               dim = excluded.dim,
               hash = excluded.hash,
               vector = excluded.vector,
               created_at = datetime('now')`,
            [item.kind, item.refId, item.userId, currentModel, vector.length, contentHash(currentModel, item.text), encodeVector(vector)]
          );
        }
        await run(db, 'COMMIT');
      } catch (err) {
        await run(db, 'ROLLBACK');
        throw err;
      }
      return batch.length;
    },

    async similarJobs(jobId: number, k: number): Promise<SimilarJobsResult> {
      const job = await get<{ id: number; user_id: number | null }>(
        db,
        `SELECT id, user_id FROM jobs WHERE id = ?`,
        [jobId]
      );
      if (!job) return { state: 'missing-job' };
      if (job.user_id == null) return { state: 'not-embedded' };

      const currentModel = model();
      const rows = await all<VectorRow>(
        db,
        `SELECT e.ref_id, e.vector, j.title, j.company
         FROM embeddings e
         JOIN jobs j ON j.id = e.ref_id AND j.user_id = e.user_id
         WHERE e.kind = 'job' AND e.user_id = ? AND e.model = ?
         ORDER BY e.ref_id`,
        [job.user_id, currentModel]
      );
      const mine = rows.find((row) => row.ref_id === jobId);
      if (!mine) return { state: 'not-embedded' };
      const query = decodeVector(asBuffer(mine.vector));
      const ranked = topK(
        query,
        rows
          .filter((row) => row.ref_id !== jobId)
          .map((row) => ({
            item: row,
            vector: decodeVector(asBuffer(row.vector)),
          })),
        k
      );
      return {
        state: 'ok',
        matches: ranked.map((row) => ({
          id: row.item.ref_id,
          title: row.item.title ?? '',
          company: row.item.company ?? null,
          score: row.score,
        })),
      };
    },

    async nearestChunks(userId: number, text: string, k: number): Promise<NearestChunksResult> {
      if (!provider) return { state: 'off' };
      const currentModel = model();
      const rows = await all<VectorRow>(
        db,
        `SELECT e.ref_id, e.vector, c.heading, c.text
         FROM embeddings e
         JOIN resume_chunks c ON c.user_id = e.user_id AND c.idx = e.ref_id
         WHERE e.kind = 'resume' AND e.user_id = ? AND e.model = ?
         ORDER BY e.ref_id`,
        [userId, currentModel]
      );
      if (rows.length === 0) return { state: 'not-embedded' };
      const [query] = await provider.embed([text]);
      if (!query) throw new Error('Embedding provider returned an unexpected count');
      const ranked = topK(
        l2normalize(query),
        rows.map((row) => ({
          item: row,
          vector: decodeVector(asBuffer(row.vector)),
        })),
        k
      );
      return {
        state: 'ok',
        matches: ranked.map((row) => ({
          index: row.item.ref_id,
          heading: row.item.heading ?? null,
          text: row.item.text ?? '',
          score: row.score,
        })),
      };
    },
  };
}
