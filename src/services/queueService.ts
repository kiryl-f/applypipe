import sqlite3 from 'sqlite3';
import { all, get, run } from '../db/query';
import { logger } from '../utils/logger';

export interface QueueItem {
  id: number;
  job_data: string;
  status: string;
  attempts: number;
}

export interface QueueTask {
  id: number;
  type: string;
  jobId: number | null;
  status: string;
}

export interface NearMiss {
  title: string;
  reason: 'location' | 'excluded' | 'region';
  detail: string;
}

export interface SearchSourceSummary {
  source: string;
  company: string;
  fetched: number;
  matched: number;
  /** Null when the stored run predates drop reasons. */
  droppedTitle: number | null;
  droppedExcluded: number | null;
  droppedLocation: number | null;
  droppedRegion: number | null;
  added: number;
  alreadyHad: number;
  dismissed: number | null;
  overCap: number | null;
  saveErrors: number | null;
  errors: number;
  errorMessage: string | null;
  nearMisses: NearMiss[];
}

export interface SearchProgress {
  step: 'fetching' | 'matching' | 'saving';
  source: string;
  index: number;
  total: number;
  summaries: SearchSourceSummary[];
  locations: string[];
}

export interface StoredSearchResult {
  summaries: SearchSourceSummary[];
  notes: string[];
  locations: string[];
  createdAt: string;
}

export interface QueueSummary {
  pending: number;
  retrying: number;
  processing: number;
  failed: number;
  recentErrors: Array<{ id: number; error_message: string; created_at: string }>;
  tasks: QueueTask[];
  lastSearch: StoredSearchResult | null;
  searchProgress: SearchProgress | null;
}

export interface QueueService {
  enqueue(jobData: unknown, userId?: number | null): Promise<{ queueId: number }>;
  hasActiveUrl(url: string, userId: number): Promise<boolean>;
  hasPendingTask(userId: number, type: string, jobId?: number): Promise<boolean>;
  leaseNextJob(workerId: string): Promise<QueueItem | null>;
  completeJob(queueId: number, result?: unknown): Promise<void>;
  recordProgress(queueId: number, progress: SearchProgress): Promise<void>;
  failJob(queueId: number, errorMessage: string, maxAttempts?: number): Promise<{ final: boolean }>;
  dropPendingFitChecks(userId: number): Promise<void>;
  getQueueSummary(userId: number): Promise<QueueSummary>;
  latestTaskCreatedAt(userId: number, type: string): Promise<string | null>;
}

interface ActiveRow {
  id: number;
  job_data: string;
  status: string;
}

function readPayload(jobData: string): { type?: string; url?: string; jobId?: number } {
  try {
    const data = JSON.parse(jobData) as { type?: unknown; url?: unknown; jobId?: unknown };
    return {
      type: typeof data.type === 'string' ? data.type : undefined,
      url: typeof data.url === 'string' ? data.url : undefined,
      jobId: typeof data.jobId === 'number' ? data.jobId : undefined,
    };
  } catch {
    return {};
  }
}

function toTask(row: ActiveRow): QueueTask {
  const payload = readPayload(row.job_data);
  return {
    id: row.id,
    type: payload.type ?? 'legacy',
    jobId: payload.jobId ?? null,
    status: row.status,
  };
}

function readCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

function optionalCount(row: Record<string, unknown>, key: string): number | null {
  if (!Object.prototype.hasOwnProperty.call(row, key) || row[key] === null || row[key] === undefined) return null;
  return readCount(row[key]);
}

function parseNearMisses(value: unknown): NearMiss[] {
  if (!Array.isArray(value)) return [];
  const misses: NearMiss[] = [];
  for (const item of value) {
    const row = (item ?? {}) as Record<string, unknown>;
    const reason =
      row.reason === 'location' || row.reason === 'excluded' || row.reason === 'region' ? row.reason : null;
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const detail = typeof row.detail === 'string' ? row.detail.trim() : '';
    if (!reason || !title || !detail) continue;
    misses.push({ title, reason, detail });
    if (misses.length === 3) break;
  }
  return misses;
}

export function parseSourceSummary(item: unknown): SearchSourceSummary {
  const row = (item ?? {}) as Record<string, unknown>;
  const errorRaw = typeof row.errorMessage === 'string' ? row.errorMessage : row.error_message;
  const errorMessage = typeof errorRaw === 'string' && errorRaw.trim() ? errorRaw.trim() : null;
  return {
    source: typeof row.source === 'string' ? row.source : 'unknown',
    company: typeof row.company === 'string' ? row.company : '',
    fetched: readCount(row.fetched),
    matched: readCount(row.matched),
    droppedTitle: optionalCount(row, 'droppedTitle'),
    droppedExcluded: optionalCount(row, 'droppedExcluded'),
    droppedLocation: optionalCount(row, 'droppedLocation'),
    droppedRegion: optionalCount(row, 'droppedRegion'),
    added: 'added' in row ? readCount(row.added) : readCount(row.saved),
    alreadyHad: readCount(row.alreadyHad),
    dismissed: optionalCount(row, 'dismissed'),
    overCap: optionalCount(row, 'overCap'),
    saveErrors: optionalCount(row, 'saveErrors'),
    errors: readCount(row.errors),
    errorMessage,
    nearMisses: parseNearMisses(row.nearMisses),
  };
}

export function parseSearchProgress(raw: string | null): SearchProgress | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const step = parsed.step;
    if (step !== 'fetching' && step !== 'matching' && step !== 'saving') return null;
    const index = readCount(parsed.index);
    const total = readCount(parsed.total);
    if (index < 1 || total < 1) return null;
    const source = typeof parsed.source === 'string' ? parsed.source.trim() : '';
    if (!source) return null;
    const summaries = Array.isArray(parsed.summaries) ? parsed.summaries.map(parseSourceSummary) : [];
    const locations = Array.isArray(parsed.locations)
      ? parsed.locations.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    return { step, source, index, total, summaries, locations };
  } catch {
    return null;
  }
}

export function parseSearchResult(raw: string | null, createdAt: string): StoredSearchResult | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { summaries?: unknown; notes?: unknown; locations?: unknown; step?: unknown };
    if (parsed.step === 'fetching' || parsed.step === 'matching' || parsed.step === 'saving') return null;
    if (!Array.isArray(parsed.summaries)) return null;
    const summaries = parsed.summaries.map(parseSourceSummary);
    const notes = Array.isArray(parsed.notes)
      ? parsed.notes.filter((note): note is string => typeof note === 'string')
      : [];
    const locations = Array.isArray(parsed.locations)
      ? parsed.locations.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    return { summaries, notes, locations, createdAt };
  } catch {
    return null;
  }
}

export function createQueueService(db: sqlite3.Database): QueueService {
  async function activeRows(userId: number): Promise<ActiveRow[]> {
    return all<ActiveRow>(
      db,
      `SELECT id, job_data, status
       FROM job_queue
       WHERE user_id = ? AND status IN ('PENDING', 'PROCESSING')
       ORDER BY id ASC`,
      [userId]
    );
  }

  return {
    enqueue: async (jobData: unknown, userId?: number | null): Promise<{ queueId: number }> => {
      const result = await run(db, `INSERT INTO job_queue (job_data, user_id) VALUES (?, ?)`, [
        JSON.stringify(jobData),
        userId ?? null,
      ]);
      logger.debug('Job enqueued successfully', { queueId: result.lastID });
      return { queueId: result.lastID };
    },

    hasActiveUrl: async (url: string, userId: number): Promise<boolean> => {
      const rows = await activeRows(userId);
      return rows.some((row) => readPayload(row.job_data).url === url);
    },

    hasPendingTask: async (userId: number, type: string, jobId?: number): Promise<boolean> => {
      const rows = await activeRows(userId);
      return rows.some((row) => {
        const payload = readPayload(row.job_data);
        if (payload.type !== type) return false;
        if (jobId !== undefined && payload.jobId !== jobId) return false;
        return true;
      });
    },

    leaseNextJob: (workerId: string): Promise<QueueItem | null> => {
      return new Promise((resolve, reject) => {
        db.serialize(() => {
          db.run('BEGIN TRANSACTION', (err) => {
            if (err) return reject(err);

            // Cover letters and searches run before fit checks and CV suggestions.
            const findQuery = `
              SELECT id, job_data, status, attempts
              FROM job_queue
              WHERE status = 'PENDING'
                 OR (status = 'PROCESSING' AND locked_until < datetime('now'))
              ORDER BY
                CASE
                  WHEN json_extract(job_data, '$.type') IN ('fit_check', 'profile_suggest') THEN 1
                  ELSE 0
                END ASC,
                created_at ASC
              LIMIT 1
            `;

            db.get(findQuery, [], (findErr, row: QueueItem | undefined) => {
              if (findErr) {
                db.run('ROLLBACK');
                return reject(findErr);
              }

              if (!row) {
                db.run('ROLLBACK');
                return resolve(null);
              }

              const updateQuery = `
                UPDATE job_queue
                SET status = 'PROCESSING',
                    attempts = attempts + 1,
                    locked_until = datetime('now', '+180 seconds')
                WHERE id = ?
              `;

              db.run(updateQuery, [row.id], (updateErr) => {
                if (updateErr) {
                  db.run('ROLLBACK');
                  return reject(updateErr);
                }

                db.run('COMMIT', (commitErr) => {
                  if (commitErr) return reject(commitErr);
                  logger.debug(`Worker ${workerId} leased queue item`, { queueId: row.id });
                  resolve(row);
                });
              });
            });
          });
        });
      });
    },

    completeJob: async (queueId: number, result?: unknown): Promise<void> => {
      const payload = result === undefined ? null : JSON.stringify(result);
      await run(
        db,
        `UPDATE job_queue SET status = 'COMPLETED', locked_until = NULL, result_json = ? WHERE id = ?`,
        [payload, queueId]
      );
      logger.debug('Queue item marked completed', { queueId });
    },

    recordProgress: async (queueId: number, progress: SearchProgress): Promise<void> => {
      await run(
        db,
        `UPDATE job_queue SET result_json = ? WHERE id = ? AND status = 'PROCESSING'`,
        [JSON.stringify(progress), queueId]
      );
    },

    failJob: async (queueId: number, errorMessage: string, maxAttempts = 3): Promise<{ final: boolean }> => {
      const row = await get<{ attempts: number }>(db, `SELECT attempts FROM job_queue WHERE id = ?`, [queueId]);
      const attempts = row?.attempts ?? 0;
      const final = attempts >= maxAttempts;
      const newStatus = final ? 'DEAD_LETTER' : 'PENDING';
      await run(
        db,
        `UPDATE job_queue
         SET status = ?, error_message = ?, locked_until = NULL
         WHERE id = ?`,
        [newStatus, errorMessage, queueId]
      );
      logger.warn(`Queue item failed and routed to ${newStatus}`, {
        queueId,
        attempts,
        error: errorMessage,
      });
      return { final };
    },

    dropPendingFitChecks: async (userId: number): Promise<void> => {
      await run(
        db,
        `DELETE FROM job_queue
         WHERE user_id = ?
           AND status = 'PENDING'
           AND json_extract(job_data, '$.type') = 'fit_check'`,
        [userId]
      );
    },

    getQueueSummary: async (userId: number): Promise<QueueSummary> => {
      const counts = await get<{ pending: number; retrying: number; processing: number; failed: number }>(
        db,
        `SELECT
           COALESCE(SUM(CASE
             WHEN status = 'PENDING' AND (error_message IS NULL OR TRIM(error_message) = '') THEN 1
             ELSE 0
           END), 0) AS pending,
           COALESCE(SUM(CASE
             WHEN status = 'PENDING' AND error_message IS NOT NULL AND TRIM(error_message) != '' THEN 1
             ELSE 0
           END), 0) AS retrying,
           COALESCE(SUM(CASE WHEN status = 'PROCESSING' THEN 1 ELSE 0 END), 0) AS processing,
           COALESCE(SUM(CASE WHEN status IN ('FAILED', 'DEAD_LETTER') THEN 1 ELSE 0 END), 0) AS failed
         FROM job_queue
         WHERE user_id = ?`,
        [userId]
      );

      const recentErrors = await all<{ id: number; error_message: string; created_at: string }>(
        db,
        `SELECT id, error_message, created_at
         FROM job_queue
         WHERE user_id = ?
           AND error_message IS NOT NULL
           AND TRIM(error_message) != ''
           AND status IN ('PENDING', 'FAILED', 'DEAD_LETTER')
         ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, id DESC
         LIMIT 5`,
        [userId]
      );

      const tasks = (await activeRows(userId)).map(toTask);
      const lastRow = await get<{ result_json: string | null; created_at: string }>(
        db,
        `SELECT result_json, created_at
         FROM job_queue
         WHERE user_id = ?
           AND status = 'COMPLETED'
           AND result_json IS NOT NULL
           AND json_extract(job_data, '$.type') = 'search'
         ORDER BY id DESC
         LIMIT 1`,
        [userId]
      );
      const progressRow = await get<{ result_json: string | null }>(
        db,
        `SELECT result_json
         FROM job_queue
         WHERE user_id = ?
           AND status = 'PROCESSING'
           AND json_extract(job_data, '$.type') = 'search'
         ORDER BY id DESC
         LIMIT 1`,
        [userId]
      );

      return {
        pending: counts?.pending ?? 0,
        retrying: counts?.retrying ?? 0,
        processing: counts?.processing ?? 0,
        failed: counts?.failed ?? 0,
        recentErrors,
        tasks,
        lastSearch: lastRow ? parseSearchResult(lastRow.result_json, lastRow.created_at) : null,
        searchProgress: parseSearchProgress(progressRow?.result_json ?? null),
      };
    },

    latestTaskCreatedAt: async (userId: number, type: string): Promise<string | null> => {
      const row = await get<{ created_at: string }>(
        db,
        `SELECT created_at
         FROM job_queue
         WHERE user_id = ? AND json_extract(job_data, '$.type') = ?
         ORDER BY id DESC
         LIMIT 1`,
        [userId, type]
      );
      return row?.created_at ?? null;
    },
  };
}
