import { createHash } from 'node:crypto';
import sqlite3 from 'sqlite3';
import { all, get, run } from '../db/query';
import { FitAssessment, isFitLevel } from './fitReply';

export const FIT_ACCOUNT_ERROR = 'account';
export const FIT_TRANSIENT_ERROR = 'transient';
export const FIT_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

export interface FitTarget {
  id: number;
  title: string;
  company: string | null;
  location: string | null;
  description: string;
  status: string;
  fitInputHash: string | null;
  fitLevel: number | null;
  fitVerdict: string | null;
  fitCheckedAt: string | null;
  fitError: string | null;
}

export interface FitDueInput {
  status: string;
  title: string;
  description: string | null;
  fitInputHash: string | null;
  fitLevel: number | null;
  fitVerdict: string | null;
  fitCheckedAt: string | null;
  fitError: string | null;
}

export interface FitService {
  listDue(userId: number, resume: string): Promise<number[]>;
  getTarget(jobId: number, userId: number): Promise<FitTarget | null>;
  saveResult(jobId: number, userId: number, hash: string, result: FitAssessment): Promise<void>;
  saveFailure(jobId: number, userId: number, hash: string, error: string): Promise<void>;
  markAccountError(userId: number, jobId: number): Promise<void>;
  hasAccountError(userId: number): Promise<boolean>;
  countRecentChecks(userId: number): Promise<number>;
}

interface DueRow {
  id: number;
  title: string;
  description: string | null;
  status: string | null;
  fit_input_hash: string | null;
  fit_level: number | null;
  fit_verdict: string | null;
  fit_checked_at: string | null;
  fit_error: string | null;
}

interface TargetRow extends DueRow {
  company: string | null;
  location: string | null;
}

export function fitInputHash(resume: string, title: string, description: string): string {
  return createHash('sha256')
    .update('resume\0')
    .update(resume)
    .update('\0title\0')
    .update(title)
    .update('\0description\0')
    .update(description)
    .digest('hex');
}

function retryWindowElapsed(checkedAt: string | null, now: number): boolean {
  if (!checkedAt?.trim()) return false;
  const time = Date.parse(checkedAt);
  if (Number.isNaN(time)) return false;
  return now - time >= FIT_RETRY_AFTER_MS;
}

/**
 * A blank description is not due. The handler completes those without storing a
 * hash, so treating them as due would enqueue them on every pass.
 * An old verdict with no level is due once, so it is re-checked on the new scale.
 * A stored failure becomes due again 24 hours after it was recorded.
 */
export function isFitDue(input: FitDueInput, resume: string, now = Date.now()): boolean {
  if (input.status !== 'new' && input.status !== 'saved') return false;
  const description = input.description?.trim() ?? '';
  if (!description || !resume.trim()) return false;
  const hash = fitInputHash(resume, input.title, description);
  if (hash !== (input.fitInputHash ?? '')) return true;
  if (input.fitVerdict?.trim() && !isFitLevel(input.fitLevel)) return true;
  if (input.fitError?.trim() && retryWindowElapsed(input.fitCheckedAt, now)) return true;
  return false;
}

function dueFromRow(row: DueRow): FitDueInput {
  return {
    status: row.status ?? '',
    title: row.title,
    description: row.description,
    fitInputHash: row.fit_input_hash,
    fitLevel: isFitLevel(row.fit_level) ? row.fit_level : null,
    fitVerdict: row.fit_verdict,
    fitCheckedAt: row.fit_checked_at,
    fitError: row.fit_error,
  };
}

export function createFitService(db: sqlite3.Database): FitService {
  return {
    listDue: async (userId: number, resume: string): Promise<number[]> => {
      const rows = await all<DueRow>(
        db,
        `SELECT id, title, description, status, fit_input_hash, fit_level, fit_verdict, fit_checked_at, fit_error
         FROM jobs
         WHERE user_id = ?
           AND status IN ('new', 'saved')
           AND description IS NOT NULL
           AND TRIM(description) != ''
         ORDER BY COALESCE(match_score, 0) DESC, id ASC`,
        [userId]
      );
      return rows.filter((row) => isFitDue(dueFromRow(row), resume)).map((row) => row.id);
    },

    getTarget: async (jobId: number, userId: number): Promise<FitTarget | null> => {
      const row = await get<TargetRow>(
        db,
        `SELECT id, title, company, location, description, status, fit_input_hash, fit_level, fit_verdict, fit_checked_at, fit_error
         FROM jobs
         WHERE id = ? AND user_id = ?`,
        [jobId, userId]
      );
      if (!row) return null;
      const due = dueFromRow(row);
      return {
        id: row.id,
        title: row.title,
        company: row.company,
        location: row.location,
        description: row.description?.trim() ?? '',
        status: due.status,
        fitInputHash: due.fitInputHash,
        fitLevel: due.fitLevel,
        fitVerdict: due.fitVerdict,
        fitCheckedAt: due.fitCheckedAt,
        fitError: due.fitError,
      };
    },

    saveResult: async (jobId: number, userId: number, hash: string, result: FitAssessment): Promise<void> => {
      const checkedAt = new Date().toISOString();
      await run(
        db,
        `UPDATE jobs
         SET fit_level = ?,
             fit_verdict = NULL,
             fit_json = ?,
             fit_input_hash = ?,
             fit_checked_at = ?,
             fit_error = NULL
         WHERE id = ? AND user_id = ?`,
        [
          result.level,
          JSON.stringify({ summary: result.summary, strengths: result.strengths, gaps: result.gaps }),
          hash,
          checkedAt,
          jobId,
          userId,
        ]
      );
    },

    saveFailure: async (jobId: number, userId: number, hash: string, _error: string): Promise<void> => {
      const checkedAt = new Date().toISOString();
      await run(
        db,
        `UPDATE jobs
         SET fit_level = NULL,
             fit_verdict = NULL,
             fit_json = NULL,
             fit_input_hash = ?,
             fit_checked_at = ?,
             fit_error = ?
         WHERE id = ? AND user_id = ?`,
        [hash, checkedAt, FIT_TRANSIENT_ERROR, jobId, userId]
      );
    },

    markAccountError: async (userId: number, jobId: number): Promise<void> => {
      const checkedAt = new Date().toISOString();
      await run(
        db,
        `UPDATE jobs
         SET fit_level = NULL,
             fit_verdict = NULL,
             fit_json = NULL,
             fit_input_hash = NULL,
             fit_checked_at = ?,
             fit_error = ?
         WHERE id = ? AND user_id = ?`,
        [checkedAt, FIT_ACCOUNT_ERROR, jobId, userId]
      );
      await run(
        db,
        `UPDATE jobs
         SET fit_checked_at = ?,
             fit_error = ?
         WHERE user_id = ?
           AND status IN ('new', 'saved')
           AND fit_level IS NULL
           AND (fit_error IS NULL OR TRIM(fit_error) = '')
           AND description IS NOT NULL
           AND TRIM(description) != ''`,
        [checkedAt, FIT_ACCOUNT_ERROR, userId]
      );
    },

    hasAccountError: async (userId: number): Promise<boolean> => {
      const row = await get<{ id: number }>(
        db,
        `SELECT id FROM jobs WHERE user_id = ? AND fit_error = ? LIMIT 1`,
        [userId, FIT_ACCOUNT_ERROR]
      );
      return Boolean(row);
    },

    countRecentChecks: async (userId: number): Promise<number> => {
      const row = await get<{ count: number }>(
        db,
        `SELECT COUNT(*) AS count
         FROM job_queue
         WHERE user_id = ?
           AND json_extract(job_data, '$.type') = 'fit_check'
           AND datetime(created_at) >= datetime('now', '-1 day')`,
        [userId]
      );
      return row?.count ?? 0;
    },
  };
}
