import sqlite3 from 'sqlite3';
import { logger } from '../utils/logger';

export interface QueueItem {
  id: number;
  job_data: string;
  status: string;
  attempts: number;
}

export interface QueueSummary {
  pending: number;
  retrying: number;
  processing: number;
  failed: number;
  recentErrors: Array<{ id: number; error_message: string; created_at: string }>;
}

export interface QueueService {
  enqueue(jobData: any): Promise<{ queueId: number }>;
  hasActiveUrl(url: string): Promise<boolean>;
  leaseNextJob(workerId: string): Promise<QueueItem | null>;
  completeJob(queueId: number): Promise<void>;
  failJob(queueId: number, errorMessage: string, maxAttempts?: number): Promise<void>;
  getQueueSummary(): Promise<QueueSummary>;
}

export function createQueueService(db: sqlite3.Database): QueueService {
  return {
    enqueue: (jobData: any): Promise<{ queueId: number }> => {
      return new Promise((resolve, reject) => {
        const query = `INSERT INTO job_queue (job_data) VALUES (?)`;
        db.run(query, [JSON.stringify(jobData)], function (err) {
          if (err) return reject(err);
          logger.debug('Job enqueued successfully', { queueId: this.lastID });
          resolve({ queueId: this.lastID });
        });
      });
    },

    hasActiveUrl: (url: string): Promise<boolean> => {
      return new Promise((resolve, reject) => {
        db.all(
          `SELECT job_data FROM job_queue WHERE status IN ('PENDING', 'PROCESSING')`,
          [],
          (err, rows: Array<{ job_data: string }> = []) => {
            if (err) return reject(err);
            const taken = rows.some((row) => {
              try {
                const data = JSON.parse(row.job_data) as { url?: unknown };
                return data.url === url;
              } catch {
                return false;
              }
            });
            resolve(taken);
          }
        );
      });
    },

    leaseNextJob: (workerId: string): Promise<QueueItem | null> => {
      return new Promise((resolve, reject) => {
        db.serialize(() => {
          db.run('BEGIN TRANSACTION', (err) => {
            if (err) return reject(err);

            const findQuery = `
              SELECT id, job_data, status, attempts
              FROM job_queue
              WHERE status = 'PENDING'
                 OR (status = 'PROCESSING' AND locked_until < datetime('now'))
              ORDER BY created_at ASC
              LIMIT 1
            `;

            db.get(findQuery, [], (err, row: any) => {
              if (err) {
                db.run('ROLLBACK');
                return reject(err);
              }

              if (!row) {
                db.run('ROLLBACK');
                return resolve(null);
              }

              const updateQuery = `
                UPDATE job_queue
                SET status = 'PROCESSING',
                    attempts = attempts + 1,
                    locked_until = datetime('now', '+60 seconds')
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
                  resolve(row as QueueItem);
                });
              });
            });
          });
        });
      });
    },

    completeJob: (queueId: number): Promise<void> => {
      return new Promise((resolve, reject) => {
        const query = `UPDATE job_queue SET status = 'COMPLETED', locked_until = NULL WHERE id = ?`;
        db.run(query, [queueId], (err) => {
          if (err) return reject(err);
          logger.debug('Queue item marked completed', { queueId });
          resolve();
        });
      });
    },

    failJob: (queueId: number, errorMessage: string, maxAttempts = 3): Promise<void> => {
      return new Promise((resolve, reject) => {
        db.get(`SELECT attempts FROM job_queue WHERE id = ?`, [queueId], (err, row: any) => {
          if (err) return reject(err);

          const attempts = row ? row.attempts : 0;
          const newStatus = attempts >= maxAttempts ? 'DEAD_LETTER' : 'PENDING';

          const updateQuery = `
            UPDATE job_queue
            SET status = ?,
                error_message = ?,
                locked_until = NULL
            WHERE id = ?
          `;

          db.run(updateQuery, [newStatus, errorMessage, queueId], (updateErr) => {
            if (updateErr) return reject(updateErr);
            logger.warn(`Queue item failed and routed to ${newStatus}`, { queueId, attempts, error: errorMessage });
            resolve();
          });
        });
      });
    },

    getQueueSummary: (): Promise<QueueSummary> => {
      return new Promise((resolve, reject) => {
        const countsQuery = `
          SELECT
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
        `;

        db.get(
          countsQuery,
          [],
          (
            err: Error | null,
            counts: { pending: number; retrying: number; processing: number; failed: number } | undefined
          ) => {
            if (err) return reject(err);

            db.all(
              `SELECT id, error_message, created_at
               FROM job_queue
               WHERE error_message IS NOT NULL
                 AND TRIM(error_message) != ''
                 AND status IN ('PENDING', 'FAILED', 'DEAD_LETTER')
               ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, id DESC
               LIMIT 5`,
              [],
              (
                err2: Error | null,
                errRows: Array<{ id: number; error_message: string; created_at: string }> = []
              ) => {
                if (err2) return reject(err2);

                resolve({
                  pending: counts?.pending ?? 0,
                  retrying: counts?.retrying ?? 0,
                  processing: counts?.processing ?? 0,
                  failed: counts?.failed ?? 0,
                  recentErrors: errRows,
                });
              }
            );
          }
        );
      });
    },
  };
}
