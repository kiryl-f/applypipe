import sqlite3 from 'sqlite3';
import { all, get, run } from '../db/query';
import { FIT_ACCOUNT_ERROR, isFitDue } from './fitService';
import { FitLevel, isFitLevel } from './fitReply';
import { MatchReasons } from './searchMatch';

export type JobStatus = 'new' | 'saved' | 'applied' | 'passed';

export interface JobInput {
  title: string;
  company?: string;
  url: string;
  description?: string;
  cover_letter?: string;
  location?: string;
  source?: string;
  external_id?: string;
  posted_at?: string;
  status?: JobStatus;
  match_score?: number;
  match_reasons?: string | null;
  notes?: string;
  applied_at?: string | null;
  user_id?: number | null;
}

export interface JobRecord extends JobInput {
  id: number;
  created_at: string;
}

export type FitState = 'none' | 'pending' | 'done' | 'failed';
export type FitFailure = 'account' | 'transient';

export interface JobFit {
  level: FitLevel;
  summary: string;
  strengths: string[];
  gaps: string[];
  checkedAt: string;
}

export interface FitReadContext {
  resume: string;
  aiAvailable: boolean;
}

export interface JobCvPreview {
  score: number;
  chunk: { heading: string | null; text: string };
}

export interface JobDto {
  id: number;
  title: string;
  company: string | null;
  url: string;
  description: string | null;
  coverLetter: string | null;
  createdAt: string;
  location: string | null;
  source: string | null;
  externalId: string | null;
  postedAt: string | null;
  status: JobStatus;
  matchScore: number;
  matchReasons: MatchReasons | null;
  notes: string;
  appliedAt: string | null;
  fit: JobFit | null;
  fitState: FitState;
  fitFailure: FitFailure | null;
  cvMatch?: JobCvPreview | null;
}

export interface JobFacets {
  companies: string[];
  locations: string[];
  sources: string[];
}

export interface JobListFilters {
  userId: number;
  query?: string;
  company?: string;
  location?: string;
  source?: string;
  status?: string;
  hasLetter?: string;
  postedWithinDays?: number;
  fit?: 'unchecked';
  minFit?: 2 | 3 | 4 | 5;
}

export interface StatusCounts {
  new: number;
  saved: number;
  applied: number;
  passed: number;
}

export interface JobListResult {
  jobs: JobDto[];
  matched: number;
  total: number;
  truncated: boolean;
  counts: StatusCounts;
}

export interface JobListOptions {
  cap?: number;
  /** Score every filtered id, then order before the cap. Omitted keeps fit order. */
  cvSort?: (jobIds: number[]) => Promise<Map<number, JobCvPreview>>;
}

const LIST_CAP = 400;

const FIT_ORDER = `
  CASE WHEN status = 'new' THEN 0 ELSE 1 END ASC,
  CASE
    WHEN status != 'new' THEN 0
    WHEN fit_level = 5 THEN 0
    WHEN fit_level = 4 THEN 1
    WHEN fit_level = 3 THEN 2
    WHEN fit_level IS NULL THEN 3
    WHEN fit_level = 2 THEN 4
    ELSE 5
  END ASC,
  CASE WHEN status = 'new' THEN COALESCE(match_score, 0) ELSE 0 END DESC,
  datetime(COALESCE(posted_at, created_at)) DESC,
  id DESC
`;

const POSTED_WINDOWS: Record<number, string> = {
  1: '-1 days',
  7: '-7 days',
  30: '-30 days',
  90: '-90 days',
};

interface JobRow {
  id: number;
  title: string;
  company: string | null;
  url: string;
  description: string | null;
  cover_letter: string | null;
  created_at: string;
  location: string | null;
  source: string | null;
  external_id: string | null;
  posted_at: string | null;
  status: string | null;
  match_score: number | null;
  match_reasons: string | null;
  notes: string | null;
  applied_at: string | null;
  user_id: number | null;
  fit_verdict: string | null;
  fit_level: number | null;
  fit_json: string | null;
  fit_input_hash: string | null;
  fit_checked_at: string | null;
  fit_error: string | null;
}

export function isJobStatus(value: unknown): value is JobStatus {
  return value === 'new' || value === 'saved' || value === 'applied' || value === 'passed';
}

function parseMatchReasons(raw: string | null): MatchReasons | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const skills = Array.isArray(record.skills)
      ? record.skills.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
    return {
      titleTerm: typeof record.titleTerm === 'string' && record.titleTerm.trim() ? record.titleTerm : null,
      skills,
      location: typeof record.location === 'string' && record.location.trim() ? record.location : null,
    };
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function parseStoredFit(row: JobRow): JobFit | null {
  if (!isFitLevel(row.fit_level)) return null;
  if (!row.fit_checked_at?.trim() || !row.fit_json?.trim()) return null;
  try {
    const parsed = JSON.parse(row.fit_json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.summary !== 'string' || !record.summary.trim()) return null;
    const strengths = stringList(record.strengths);
    const gaps = stringList(record.gaps);
    if (!strengths || !gaps) return null;
    return {
      level: row.fit_level,
      summary: record.summary.trim(),
      strengths,
      gaps,
      checkedAt: row.fit_checked_at,
    };
  } catch {
    return null;
  }
}

function deriveFit(
  row: JobRow,
  ctx?: FitReadContext
): { fit: JobFit | null; fitState: FitState; fitFailure: FitFailure | null } {
  const fit = parseStoredFit(row);
  const enabled = Boolean(ctx?.aiAvailable && ctx.resume.trim());
  if (!enabled || !ctx) return { fit, fitState: 'none', fitFailure: null };
  const due = isFitDue(
    {
      status: row.status ?? '',
      title: row.title,
      description: row.description,
      fitInputHash: row.fit_input_hash,
      fitLevel: isFitLevel(row.fit_level) ? row.fit_level : null,
      fitVerdict: row.fit_verdict,
      fitCheckedAt: row.fit_checked_at,
      fitError: row.fit_error,
    },
    ctx.resume
  );
  if (row.fit_error?.trim() === FIT_ACCOUNT_ERROR) {
    return { fit: null, fitState: 'failed', fitFailure: 'account' };
  }
  if (due) return { fit, fitState: 'pending', fitFailure: null };
  if (row.fit_error?.trim()) return { fit: null, fitState: 'failed', fitFailure: 'transient' };
  if (fit) return { fit, fitState: 'done', fitFailure: null };
  return { fit: null, fitState: 'none', fitFailure: null };
}

function toDto(row: JobRow, fitContext?: FitReadContext): JobDto {
  const fitFields = deriveFit(row, fitContext);
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    url: row.url,
    description: row.description,
    coverLetter: row.cover_letter,
    createdAt: row.created_at,
    location: row.location,
    source: row.source,
    externalId: row.external_id,
    postedAt: row.posted_at,
    status: isJobStatus(row.status) ? row.status : 'new',
    matchScore: Number.isFinite(Number(row.match_score)) ? Number(row.match_score) : 0,
    matchReasons: parseMatchReasons(row.match_reasons),
    notes: row.notes ?? '',
    appliedAt: row.applied_at,
    fit: fitFields.fit,
    fitState: fitFields.fitState,
    fitFailure: fitFields.fitFailure,
  };
}

function likeContains(value: string): string {
  return `%${value.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

interface WhereClause {
  sql: string;
  params: unknown[];
}

function buildWhere(filters: JobListFilters, options?: { skipCompany?: boolean }): WhereClause {
  const clauses = ['user_id = ?'];
  const params: unknown[] = [filters.userId];

  const query = filters.query?.trim().toLowerCase();
  if (query) {
    const needle = likeContains(query);
    clauses.push(
      `(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(company, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(location, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(description, '')) LIKE ? ESCAPE '\\')`
    );
    params.push(needle, needle, needle, needle);
  }

  if (!options?.skipCompany && filters.company && filters.company !== 'ALL') {
    clauses.push('company = ?');
    params.push(filters.company);
  }

  if (filters.location && filters.location !== 'ALL') {
    clauses.push('location = ?');
    params.push(filters.location);
  }

  if (filters.source && filters.source !== 'ALL') {
    clauses.push('source = ?');
    params.push(filters.source);
  }

  if (filters.status === 'active') {
    clauses.push(`status != 'passed'`);
  } else if (filters.status && filters.status !== 'all' && isJobStatus(filters.status)) {
    clauses.push('status = ?');
    params.push(filters.status);
  }

  if (filters.hasLetter === 'yes') {
    clauses.push(`cover_letter IS NOT NULL AND TRIM(cover_letter) != ''`);
  } else if (filters.hasLetter === 'no') {
    clauses.push(`(cover_letter IS NULL OR TRIM(cover_letter) = '')`);
  }

  if (filters.minFit !== undefined) {
    clauses.push('fit_level >= ?');
    params.push(filters.minFit);
  } else if (filters.fit === 'unchecked') {
    clauses.push('fit_level IS NULL');
  }

  const postedModifier =
    filters.postedWithinDays !== undefined ? POSTED_WINDOWS[filters.postedWithinDays] : undefined;
  if (postedModifier) {
    clauses.push(`datetime(COALESCE(posted_at, created_at)) >= datetime('now', ?)`);
    params.push(postedModifier);
  }

  return { sql: clauses.join(' AND '), params };
}

export interface RoleRef {
  company: string | null;
  title: string | null;
  dismissed: boolean;
}

export interface JobService {
  saveJob(jobData: JobInput): Promise<{ id: number }>;
  getAllJobs(): Promise<JobRecord[]>;
  listJobs(filters: JobListFilters, fit?: FitReadContext, options?: JobListOptions): Promise<JobListResult>;
  listFacets(filters: JobListFilters): Promise<JobFacets>;
  listUrls(): Promise<string[]>;
  listDismissedUrls(userId: number): Promise<string[]>;
  listRoleRefs(userId: number): Promise<RoleRef[]>;
  getById(id: number, userId: number, fit?: FitReadContext): Promise<JobDto | null>;
  findByUrl(url: string): Promise<JobRecord | null>;
  updateCoverLetter(id: number, userId: number, coverLetter: string): Promise<boolean>;
  updateStatus(id: number, userId: number, status: JobStatus): Promise<boolean>;
  updateDescription(id: number, userId: number, description: string): Promise<boolean>;
  listMissingDescriptions(source: string, limit: number): Promise<MissingDescription[]>;
  updateNotes(id: number, userId: number, notes: string): Promise<boolean>;
  deleteJob(id: number, userId: number): Promise<boolean>;
}

async function distinctValues(
  db: sqlite3.Database,
  column: 'company' | 'location' | 'source',
  where: WhereClause
): Promise<string[]> {
  const rows = await all<{ value: string | null }>(
    db,
    `SELECT DISTINCT ${column} AS value
     FROM jobs
     WHERE ${where.sql} AND ${column} IS NOT NULL AND TRIM(${column}) != ''
     ORDER BY ${column} COLLATE NOCASE`,
    where.params
  );
  return rows.map((row) => row.value).filter((value): value is string => Boolean(value));
}

function previewScore(preview: JobCvPreview | undefined): number | null {
  if (!preview || !Number.isFinite(preview.score)) return null;
  return preview.score;
}

/** Fit order is only the tie-break. The cap applies after every filtered role is scored. */
async function rowsByCvMatch(
  db: sqlite3.Database,
  where: WhereClause,
  userId: number,
  cap: number,
  cvSort: (jobIds: number[]) => Promise<Map<number, JobCvPreview>>
): Promise<{ rows: JobRow[]; previews: Map<number, JobCvPreview> }> {
  const ordered = await all<{ id: number }>(
    db,
    `SELECT id FROM jobs WHERE ${where.sql} ORDER BY ${FIT_ORDER}`,
    where.params
  );
  const ids = ordered.map((row) => row.id);
  const previews = ids.length === 0 ? new Map<number, JobCvPreview>() : await cvSort(ids);
  const ranked = ids.map((id, index) => ({ id, index, score: previewScore(previews.get(id)) }));
  // Unscored roles stay in fit order, after every role that has a vector.
  ranked.sort((a, b) => {
    if (a.score == null && b.score == null) return a.index - b.index;
    if (a.score == null) return 1;
    if (b.score == null) return -1;
    if (a.score !== b.score) return b.score - a.score;
    return a.index - b.index;
  });
  const pageIds = ranked.slice(0, Math.max(0, cap)).map((row) => row.id);
  if (pageIds.length === 0) return { rows: [], previews };
  const marks = pageIds.map(() => '?').join(', ');
  const loaded = await all<JobRow>(
    db,
    `SELECT * FROM jobs WHERE user_id = ? AND id IN (${marks})`,
    [userId, ...pageIds]
  );
  const byId = new Map(loaded.map((row) => [row.id, row]));
  return {
    rows: pageIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    }),
    previews,
  };
}

export interface MissingDescription {
  id: number;
  userId: number;
  externalId: string;
}

export function createJobService(db: sqlite3.Database): JobService {
  return {
    saveJob: async (jobData: JobInput): Promise<{ id: number }> => {
      const result = await run(
        db,
        `INSERT INTO jobs (
           title, company, url, description, cover_letter, location, source, external_id, posted_at, status, match_score, match_reasons, user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          jobData.title,
          jobData.company || null,
          jobData.url,
          jobData.description || null,
          jobData.cover_letter || null,
          jobData.location || null,
          jobData.source || 'manual',
          jobData.external_id || null,
          jobData.posted_at || null,
          jobData.status || 'new',
          typeof jobData.match_score === 'number' && Number.isFinite(jobData.match_score) ? jobData.match_score : 0,
          jobData.match_reasons ?? null,
          jobData.user_id ?? null,
        ]
      );
      return { id: result.lastID };
    },

    getAllJobs: async (): Promise<JobRecord[]> => {
      return all<JobRecord>(db, `SELECT * FROM jobs ORDER BY created_at DESC`);
    },

    listJobs: async (filters: JobListFilters, fit?: FitReadContext, options?: JobListOptions): Promise<JobListResult> => {
      const where = buildWhere(filters);
      const cap = options?.cap ?? LIST_CAP;
      const [matchedRow, totalRow, countRows] = await Promise.all([
        get<{ count: number }>(db, `SELECT COUNT(*) AS count FROM jobs WHERE ${where.sql}`, where.params),
        get<{ count: number }>(db, `SELECT COUNT(*) AS count FROM jobs WHERE user_id = ?`, [filters.userId]),
        all<{ status: string | null; count: number }>(
          db,
          `SELECT status, COUNT(*) AS count FROM jobs WHERE user_id = ? GROUP BY status`,
          [filters.userId]
        ),
      ]);
      const counts: StatusCounts = { new: 0, saved: 0, applied: 0, passed: 0 };
      for (const row of countRows) {
        if (isJobStatus(row.status)) counts[row.status] = row.count;
      }
      const matched = matchedRow?.count ?? 0;
      let page: JobRow[];
      let previews: Map<number, JobCvPreview> | undefined;
      if (options?.cvSort) {
        const sorted = await rowsByCvMatch(db, where, filters.userId, cap, options.cvSort);
        page = sorted.rows;
        previews = sorted.previews;
      } else {
        page = await all<JobRow>(
          db,
          `SELECT * FROM jobs WHERE ${where.sql} ORDER BY ${FIT_ORDER} LIMIT ?`,
          [...where.params, cap]
        );
      }
      return {
        jobs: page.map((row) => {
          const dto = toDto(row, fit);
          if (previews) dto.cvMatch = previews.get(row.id) ?? null;
          return dto;
        }),
        matched,
        total: totalRow?.count ?? 0,
        truncated: matched > page.length,
        counts,
      };
    },

    listFacets: async (filters: JobListFilters): Promise<JobFacets> => {
      const where = buildWhere(filters, { skipCompany: true });
      const [companies, locations, sources] = await Promise.all([
        distinctValues(db, 'company', where),
        distinctValues(db, 'location', where),
        distinctValues(db, 'source', where),
      ]);
      return { companies, locations, sources };
    },

    listUrls: async (): Promise<string[]> => {
      const rows = await all<{ url: string }>(db, `SELECT url FROM jobs`);
      return rows.map((row) => row.url);
    },

    listDismissedUrls: async (userId: number): Promise<string[]> => {
      const rows = await all<{ url: string }>(db, `SELECT url FROM dismissed_urls WHERE user_id = ?`, [userId]);
      return rows.map((row) => row.url);
    },

    listRoleRefs: async (userId: number): Promise<RoleRef[]> => {
      const [current, dismissed] = await Promise.all([
        all<{ company: string | null; title: string | null }>(
          db,
          `SELECT company, title FROM jobs WHERE user_id = ?`,
          [userId]
        ),
        all<{ company: string | null; title: string | null }>(
          db,
          `SELECT company, title FROM dismissed_urls WHERE user_id = ?`,
          [userId]
        ),
      ]);
      return [
        ...current.map((row) => ({ ...row, dismissed: false })),
        ...dismissed.map((row) => ({ ...row, dismissed: true })),
      ];
    },

    getById: async (id: number, userId: number, fit?: FitReadContext): Promise<JobDto | null> => {
      const row = await get<JobRow>(db, `SELECT * FROM jobs WHERE id = ? AND user_id = ?`, [id, userId]);
      return row ? toDto(row, fit) : null;
    },

    findByUrl: async (url: string): Promise<JobRecord | null> => {
      const row = await get<JobRecord>(db, `SELECT * FROM jobs WHERE url = ?`, [url]);
      return row ?? null;
    },

    updateCoverLetter: async (id: number, userId: number, coverLetter: string): Promise<boolean> => {
      const result = await run(
        db,
        `UPDATE jobs SET cover_letter = ? WHERE id = ? AND user_id = ?`,
        [coverLetter, id, userId]
      );
      return result.changes > 0;
    },

    updateStatus: async (id: number, userId: number, status: JobStatus): Promise<boolean> => {
      const result = await run(
        db,
        `UPDATE jobs
         SET status = ?,
             applied_at = CASE
               WHEN ? = 'applied' THEN COALESCE(applied_at, datetime('now'))
               ELSE applied_at
             END
         WHERE id = ? AND user_id = ?`,
        [status, status, id, userId]
      );
      return result.changes > 0;
    },

    updateDescription: async (id: number, userId: number, description: string): Promise<boolean> => {
      const result = await run(db, `UPDATE jobs SET description = ? WHERE id = ? AND user_id = ?`, [
        description,
        id,
        userId,
      ]);
      return result.changes > 0;
    },

    listMissingDescriptions: async (source: string, limit: number): Promise<MissingDescription[]> => {
      const rows = await all<{ id: number; user_id: number; external_id: string }>(
        db,
        `SELECT id, user_id, external_id FROM jobs
         WHERE source = ? AND COALESCE(description, '') = '' AND COALESCE(external_id, '') != ''
           AND user_id IS NOT NULL AND LOWER(COALESCE(status, '')) != 'passed'
         ORDER BY id DESC LIMIT ?`,
        [source, limit]
      );
      return rows.map((row) => ({ id: row.id, userId: row.user_id, externalId: row.external_id }));
    },

    updateNotes: async (id: number, userId: number, notes: string): Promise<boolean> => {
      const result = await run(db, `UPDATE jobs SET notes = ? WHERE id = ? AND user_id = ?`, [notes, id, userId]);
      return result.changes > 0;
    },

    deleteJob: async (id: number, userId: number): Promise<boolean> => {
      const existing = await get<{ url: string; source: string | null; company: string | null; title: string | null }>(
        db,
        `SELECT url, source, company, title FROM jobs WHERE id = ? AND user_id = ?`,
        [id, userId]
      );
      if (!existing) return false;

      const source = (existing.source ?? '').trim().toLowerCase();
      const url = existing.url.trim();
      await run(db, 'BEGIN');
      try {
        if (source && source !== 'manual' && url) {
          await run(
            db,
            `INSERT OR IGNORE INTO dismissed_urls (user_id, url, company, title) VALUES (?, ?, ?, ?)`,
            [userId, url, existing.company, existing.title]
          );
        }
        // No foreign key from embeddings to jobs. Drop the vectors here so a
        // deleted role cannot stay searchable while the sweep is paused or off.
        await run(db, `DELETE FROM embeddings WHERE kind = 'job' AND ref_id = ? AND user_id = ?`, [id, userId]);
        const result = await run(db, `DELETE FROM jobs WHERE id = ? AND user_id = ?`, [id, userId]);
        await run(db, 'COMMIT');
        return result.changes > 0;
      } catch (err) {
        await run(db, 'ROLLBACK').catch(() => undefined);
        throw err;
      }
    },
  };
}
