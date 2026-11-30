import { createHash } from 'node:crypto';
import sqlite3 from 'sqlite3';
import { all, get, run } from '../db/query';
import { FitAssessment } from './fitReply';

export interface FitTarget {
  id: number;
  title: string;
  company: string | null;
  location: string | null;
  description: string;
  status: string;
  fitInputHash: string | null;
}

export interface FitDueInput {
  status: string;
  title: string;
  description: string | null;
  fitInputHash: string | null;
}

export interface FitService {
  listDue(userId: number, resume: string): Promise<number[]>;
  getTarget(jobId: number, userId: number): Promise<FitTarget | null>;
  saveResult(jobId: number, userId: number, hash: string, result: FitAssessment): Promise<void>;
  saveFailure(jobId: number, userId: number, hash: string, error: string): Promise<void>;
  countRecentChecks(userId: number): Promise<number>;
}

interface DueRow {
  id: number;
  title: string;
  description: string | null;
  status: string | null;
  fit_input_hash: string | null;
}

interface TargetRow {
  id: number;
  title: string;
  company: string | null;
  location: string | null;
  description: string | null;
  status: string | null;
  fit_input_hash: string | null;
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

/**
 * A blank description is not due. The handler completes those without storing a
 * hash, so treating them as due would enqueue them on every pass.
 */
export function isFitDue(input: FitDueInput, resume: string): boolean {
  if (input.status !== 'new' && input.status !== 'saved') return false;
  const description = input.description?.trim() ?? '';
  if (!description || !resume.trim()) return false;
  return fitInputHash(resume, input.title, description) !== (input.fitInputHash ?? '');
}

export function createFitService(db: sqlite3.Database): FitService {
  return {
    listDue: async (userId: number, resume: string): Promise<number[]> => {
      const rows = await all<DueRow>(
        db,
        `SELECT id, title, description, status, fit_input_hash
         FROM jobs
         WHERE user_id = ?
           AND status IN ('new', 'saved')
           AND description IS NOT NULL
           AND TRIM(description) != ''
         ORDER BY COALESCE(match_score, 0) DESC, id ASC`,
        [userId]
      );
      return rows
        .filter((row) =>
          isFitDue(
            {
              status: row.status ?? '',
              title: row.title,
              description: row.description,
              fitInputHash: row.fit_input_hash,
            },
            resume
          )
        )
        .map((row) => row.id);
    },

    getTarget: async (jobId: number, userId: number): Promise<FitTarget | null> => {
      const row = await get<TargetRow>(
        db,
        `SELECT id, title, company, location, description, status, fit_input_hash
         FROM jobs
         WHERE id = ? AND user_id = ?`,
        [jobId, userId]
      );
      if (!row) return null;
      return {
        id: row.id,
        title: row.title,
        company: row.company,
        location: row.location,
        description: row.description?.trim() ?? '',
        status: row.status ?? 'new',
        fitInputHash: row.fit_input_hash,
      };
    },

    saveResult: async (jobId: number, userId: number, hash: string, result: FitAssessment): Promise<void> => {
      const checkedAt = new Date().toISOString();
      await run(
        db,
        `UPDATE jobs
         SET fit_verdict = ?,
             fit_json = ?,
             fit_input_hash = ?,
             fit_checked_at = ?,
             fit_error = NULL
         WHERE id = ? AND user_id = ?`,
        [
          result.verdict,
          JSON.stringify({ summary: result.summary, strengths: result.strengths, gaps: result.gaps }),
          hash,
          checkedAt,
          jobId,
          userId,
        ]
      );
    },

    saveFailure: async (jobId: number, userId: number, hash: string, error: string): Promise<void> => {
      const checkedAt = new Date().toISOString();
      await run(
        db,
        `UPDATE jobs
         SET fit_verdict = NULL,
             fit_json = NULL,
             fit_input_hash = ?,
             fit_checked_at = ?,
             fit_error = ?
         WHERE id = ? AND user_id = ?`,
        [hash, checkedAt, error.trim().slice(0, 500), jobId, userId]
      );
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
