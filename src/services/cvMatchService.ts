import sqlite3 from 'sqlite3';
import { all, get } from '../db/query';
import { CvMatch, matchRole } from '../embeddings/cvMatch';
import { decodeVector } from '../embeddings/vectors';

export type CvMatchReadiness = 'off' | 'no-cv' | 'building' | 'ready';

export interface CvMatchState {
  state: CvMatchReadiness;
  embedded: number;
  total: number;
  model: string;
}

export interface CvChunkMatch {
  index: number;
  heading: string | null;
  text: string;
  score: number;
}

export interface CvRoleMatch {
  score: number;
  chunks: CvChunkMatch[];
}

export interface CvMatchPreview {
  score: number;
  chunk: { heading: string | null; text: string };
}

export interface CvMatchService {
  cvMatchState(userId: number): Promise<CvMatchState>;
  scoreRoles(userId: number, jobIds: number[]): Promise<Map<number, CvMatch>>;
  previews(userId: number, jobIds: number[]): Promise<Map<number, CvMatchPreview>>;
  matchForRole(userId: number, jobId: number): Promise<CvRoleMatch | null>;
}

interface ChunkRow {
  idx: number;
  heading: string | null;
  text: string;
  vector: Buffer | Uint8Array;
}

interface LoadedChunk {
  index: number;
  heading: string | null;
  text: string;
  vector: Float32Array;
}

const ID_BATCH = 400;

function asBuffer(value: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}

export function createCvMatchService(
  db: sqlite3.Database,
  options: { model: string; enabled: boolean }
): CvMatchService {
  const model = options.model;
  const enabled = options.enabled;

  async function roleCounts(userId: number): Promise<{ embedded: number; total: number }> {
    const [totalRow, embeddedRow] = await Promise.all([
      get<{ count: number }>(db, `SELECT COUNT(*) AS count FROM jobs WHERE user_id = ?`, [userId]),
      get<{ count: number }>(
        db,
        `SELECT COUNT(*) AS count
         FROM jobs j
         JOIN embeddings e
           ON e.kind = 'job' AND e.ref_id = j.id AND e.user_id = j.user_id AND e.model = ?
         WHERE j.user_id = ?`,
        [model, userId]
      ),
    ]);
    return { embedded: embeddedRow?.count ?? 0, total: totalRow?.count ?? 0 };
  }

  async function loadChunks(userId: number): Promise<LoadedChunk[]> {
    const rows = await all<ChunkRow>(
      db,
      `SELECT c.idx, c.heading, c.text, e.vector
       FROM resume_chunks c
       JOIN embeddings e
         ON e.kind = 'resume' AND e.ref_id = c.idx AND e.user_id = c.user_id AND e.model = ?
       WHERE c.user_id = ?
       ORDER BY c.idx`,
      [model, userId]
    );
    return rows.map((row) => ({
      index: row.idx,
      heading: row.heading,
      text: row.text,
      vector: decodeVector(asBuffer(row.vector)),
    }));
  }

  async function loadJobVectors(userId: number, jobIds: number[]): Promise<Map<number, Float32Array>> {
    const vectors = new Map<number, Float32Array>();
    const unique = [...new Set(jobIds)];
    for (let i = 0; i < unique.length; i += ID_BATCH) {
      const batch = unique.slice(i, i + ID_BATCH);
      const marks = batch.map(() => '?').join(', ');
      const rows = await all<{ ref_id: number; vector: Buffer | Uint8Array }>(
        db,
        `SELECT ref_id, vector
         FROM embeddings
         WHERE kind = 'job' AND user_id = ? AND model = ? AND ref_id IN (${marks})`,
        [userId, model, ...batch]
      );
      for (const row of rows) vectors.set(row.ref_id, decodeVector(asBuffer(row.vector)));
    }
    return vectors;
  }

  async function rankRoles(userId: number, jobIds: number[]): Promise<{ chunks: LoadedChunk[]; matches: Map<number, CvMatch> }> {
    const chunks = jobIds.length === 0 ? [] : await loadChunks(userId);
    const matches = new Map<number, CvMatch>();
    if (chunks.length === 0 || jobIds.length === 0) return { chunks, matches };
    const vectors = await loadJobVectors(userId, jobIds);
    const scored = chunks.map((chunk) => ({ index: chunk.index, vector: chunk.vector }));
    for (const [jobId, vector] of vectors) {
      const match = matchRole(vector, scored);
      if (match) matches.set(jobId, match);
    }
    return { chunks, matches };
  }

  return {
    async cvMatchState(userId: number): Promise<CvMatchState> {
      const counts = await roleCounts(userId);
      if (!enabled) return { state: 'off', ...counts, model };
      const chunkRow = await get<{ count: number }>(
        db,
        `SELECT COUNT(*) AS count FROM resume_chunks WHERE user_id = ?`,
        [userId]
      );
      const chunks = chunkRow?.count ?? 0;
      if (chunks === 0) return { state: 'no-cv', ...counts, model };
      const embeddedRow = await get<{ count: number }>(
        db,
        `SELECT COUNT(*) AS count
         FROM resume_chunks c
         JOIN embeddings e
           ON e.kind = 'resume' AND e.ref_id = c.idx AND e.user_id = c.user_id AND e.model = ?
         WHERE c.user_id = ?`,
        [model, userId]
      );
      const embeddedChunks = embeddedRow?.count ?? 0;
      if (embeddedChunks < chunks) return { state: 'building', ...counts, model };
      return { state: 'ready', ...counts, model };
    },

    async scoreRoles(userId: number, jobIds: number[]): Promise<Map<number, CvMatch>> {
      const { matches } = await rankRoles(userId, jobIds);
      return matches;
    },

    async previews(userId: number, jobIds: number[]): Promise<Map<number, CvMatchPreview>> {
      const { chunks, matches } = await rankRoles(userId, jobIds);
      const byIndex = new Map(chunks.map((chunk) => [chunk.index, chunk]));
      const previews = new Map<number, CvMatchPreview>();
      for (const [jobId, match] of matches) {
        const best = match.chunks[0];
        if (!best) continue;
        const source = byIndex.get(best.index);
        previews.set(jobId, {
          score: match.score,
          chunk: { heading: source?.heading ?? null, text: source?.text ?? '' },
        });
      }
      return previews;
    },

    async matchForRole(userId: number, jobId: number): Promise<CvRoleMatch | null> {
      const { chunks, matches } = await rankRoles(userId, [jobId]);
      const match = matches.get(jobId);
      if (!match) return null;
      const byIndex = new Map(chunks.map((chunk) => [chunk.index, chunk]));
      return {
        score: match.score,
        chunks: match.chunks.map((chunk) => {
          const source = byIndex.get(chunk.index);
          return {
            index: chunk.index,
            heading: source?.heading ?? null,
            text: source?.text ?? '',
            score: chunk.score,
          };
        }),
      };
    },
  };
}
