import sqlite3 from 'sqlite3';
import { all, get, run } from '../db/query';
import {
  DEFAULT_REMOTE_BOARDS,
  REMOTE_BOARD_IDS,
  RemoteBoardId,
  RemoteBoardSettings,
} from '../scraper/remoteBoards';
import { ProfileSuggestions } from './suggestPrompt';

export const BOARD_SOURCES = ['greenhouse', 'lever', 'ashby'] as const;
export type BoardSource = (typeof BOARD_SOURCES)[number];

const TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export class ProfileValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProfileValidationError';
  }
}

export const SEARCH_CADENCES = ['off', '30m', 'daily'] as const;
export type SearchCadence = (typeof SEARCH_CADENCES)[number];

export interface ScheduledSearch {
  userId: number;
  cadence: Exclude<SearchCadence, 'off'>;
}

export interface BoardRecord {
  id: number;
  source: BoardSource;
  companyName: string;
  boardToken: string;
  enabled: boolean;
}

export interface ProfileRecord {
  resume: string;
  titleTerms: string[];
  skills: string[];
  excludeTerms: string[];
  locations: string[];
  remoteFrom: string[];
  boards: BoardRecord[];
  remoteBoards: RemoteBoardSettings;
  searchCadence: SearchCadence;
  configured: boolean;
  suggested: ProfileSuggestions | null;
}

export interface ProfileInput {
  resume?: unknown;
  titleTerms?: unknown;
  /** Older clients send job titles under this name. */
  keywords?: unknown;
  skills?: unknown;
  excludeTerms?: unknown;
  locations?: unknown;
  remoteFrom?: unknown;
  boards?: unknown;
  remoteBoards?: unknown;
  searchCadence?: unknown;
}

interface ProfileRow {
  resume: string;
  keywords: string;
  skills: string | null;
  exclude_terms: string | null;
  locations: string;
  search_cadence: string | null;
  suggested_json: string | null;
  remotive_enabled: number | null;
  remoteok_enabled: number | null;
  himalayas_enabled: number | null;
  remote_from: string | null;
}

function isCadence(value: unknown): value is SearchCadence {
  return SEARCH_CADENCES.includes(value as SearchCadence);
}

function readCadence(value: string | null | undefined): SearchCadence {
  return isCadence(value) ? value : 'off';
}

function parseCadence(value: unknown): SearchCadence {
  if (isCadence(value)) return value;
  throw new ProfileValidationError('Search cadence must be off, 30m, or daily');
}

function flag(value: number | null | undefined): boolean {
  return value === undefined || value === null || value !== 0;
}

function readRemoteBoards(row: ProfileRow | undefined): RemoteBoardSettings {
  if (!row) return { ...DEFAULT_REMOTE_BOARDS };
  return {
    remotive: flag(row.remotive_enabled),
    remoteok: flag(row.remoteok_enabled),
    himalayas: flag(row.himalayas_enabled),
  };
}

function parseRemoteBoards(value: unknown, current: RemoteBoardSettings): RemoteBoardSettings {
  if (value === undefined) return current;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ProfileValidationError('remoteBoards must be an object');
  }
  const record = value as Record<string, unknown>;
  const next = { ...current };
  for (const id of REMOTE_BOARD_IDS) {
    if (record[id] === undefined) continue;
    if (typeof record[id] !== 'boolean') {
      throw new ProfileValidationError(`${id} must be true or false`);
    }
    next[id] = record[id];
  }
  return next;
}

interface BoardRow {
  id: number;
  source: string;
  company_name: string;
  board_token: string;
  enabled: number;
}

function parseStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return [];
  }
}

function asStringList(value: unknown, label: string, maxItems: number): string[] {
  let items: string[] = [];
  if (Array.isArray(value)) {
    items = value.map((item) => (typeof item === 'string' ? item : ''));
  } else if (typeof value === 'string') {
    items = value.split(',');
  } else {
    throw new ProfileValidationError(`${label} must be a list`);
  }

  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const next = item.trim();
    if (!next) continue;
    const key = next.toLowerCase();
    if (seen.has(key)) continue;
    if (next.length > 60) {
      throw new ProfileValidationError(`Each ${label} entry must be 60 characters or fewer`);
    }
    seen.add(key);
    cleaned.push(next);
  }

  if (cleaned.length > maxItems) {
    const noun = label.endsWith('s') ? label : `${label}s`;
    throw new ProfileValidationError(`Use at most ${maxItems} ${noun}`);
  }
  return cleaned;
}

function isBoardSource(value: string): value is BoardSource {
  return (BOARD_SOURCES as readonly string[]).includes(value);
}

interface ParsedBoard {
  source: BoardSource;
  companyName: string;
  boardToken: string;
}

function parseBoards(value: unknown): ParsedBoard[] {
  if (!Array.isArray(value)) {
    throw new ProfileValidationError('boards must be a list');
  }
  if (value.length > 25) {
    throw new ProfileValidationError('Use at most 25 company boards');
  }

  const boards: ParsedBoard[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    const record = (item ?? {}) as Record<string, unknown>;
    const companyName = typeof record.companyName === 'string' ? record.companyName.trim() : '';
    const boardToken = typeof record.boardToken === 'string' ? record.boardToken.trim() : '';
    const sourceRaw = typeof record.source === 'string' ? record.source.trim().toLowerCase() : '';

    if (!companyName && !boardToken) continue;
    if (!companyName || !boardToken) {
      throw new ProfileValidationError('Each company board needs a name and a board token');
    }
    if (!isBoardSource(sourceRaw)) {
      throw new ProfileValidationError('Board source must be greenhouse, lever, or ashby');
    }
    if (companyName.length > 80) {
      throw new ProfileValidationError('Company names must be 80 characters or fewer');
    }
    if (!TOKEN_PATTERN.test(boardToken)) {
      throw new ProfileValidationError(
        `Board token "${boardToken}" should be the slug from the careers URL, without spaces or slashes`
      );
    }

    const key = `${sourceRaw}:${boardToken.toLowerCase()}`;
    if (seen.has(key)) {
      throw new ProfileValidationError(`Duplicate board: ${sourceRaw}/${boardToken}`);
    }
    seen.add(key);
    boards.push({ source: sourceRaw, companyName, boardToken });
  }

  return boards;
}

function parseSuggestions(raw: string | null | undefined): ProfileSuggestions | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const titleTerms = Array.isArray(record.titleTerms)
      ? record.titleTerms.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
      : [];
    const skills = Array.isArray(record.skills)
      ? record.skills.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
      : [];
    if (titleTerms.length === 0 && skills.length === 0) return null;
    return { titleTerms, skills };
  } catch {
    return null;
  }
}

function toBoard(row: BoardRow): BoardRecord {
  const source: BoardSource = isBoardSource(row.source) ? row.source : 'greenhouse';
  return {
    id: row.id,
    source,
    companyName: row.company_name,
    boardToken: row.board_token,
    enabled: row.enabled !== 0,
  };
}

async function loadBoards(db: sqlite3.Database, userId: number): Promise<BoardRecord[]> {
  const rows = await all<BoardRow>(
    db,
    `SELECT id, source, company_name, board_token, enabled
     FROM boards
     WHERE user_id = ?
     ORDER BY company_name COLLATE NOCASE, id`,
    [userId]
  );
  return rows.map(toBoard);
}

export interface ProfileService {
  getProfile(userId: number): Promise<ProfileRecord>;
  saveProfile(userId: number, input: ProfileInput): Promise<ProfileRecord>;
  saveSuggestions(userId: number, suggestions: ProfileSuggestions): Promise<void>;
  listScheduledSearches(): Promise<ScheduledSearch[]>;
  listUsersWithResume(): Promise<number[]>;
  getGoogleJobsAt(userId: number): Promise<string | null>;
  markGoogleJobsAttempt(userId: number, at: string): Promise<void>;
  getSourceCheckedAt(userId: number, source: RemoteBoardId): Promise<string | null>;
  markSourceChecked(userId: number, source: RemoteBoardId, at: string): Promise<void>;
}

export function createProfileService(db: sqlite3.Database): ProfileService {
  return {
    getProfile: async (userId: number): Promise<ProfileRecord> => {
      const row = await get<ProfileRow>(
        db,
        `SELECT resume, keywords, skills, exclude_terms, locations, remote_from, search_cadence, suggested_json,
                remotive_enabled, remoteok_enabled, himalayas_enabled
         FROM profiles WHERE user_id = ?`,
        [userId]
      );
      const boards = await loadBoards(db, userId);
      if (!row) {
        return {
          resume: '',
          titleTerms: [],
          skills: [],
          excludeTerms: [],
          locations: [],
          remoteFrom: [],
          boards,
          remoteBoards: { ...DEFAULT_REMOTE_BOARDS },
          searchCadence: 'off',
          configured: false,
          suggested: null,
        };
      }
      return {
        resume: row.resume ?? '',
        titleTerms: parseStringArray(row.keywords),
        skills: parseStringArray(row.skills),
        excludeTerms: parseStringArray(row.exclude_terms),
        locations: parseStringArray(row.locations),
        remoteFrom: parseStringArray(row.remote_from),
        boards,
        remoteBoards: readRemoteBoards(row),
        searchCadence: readCadence(row.search_cadence),
        configured: true,
        suggested: parseSuggestions(row.suggested_json),
      };
    },

    saveProfile: async (userId: number, input: ProfileInput): Promise<ProfileRecord> => {
      const current = await get<ProfileRow>(
        db,
        `SELECT resume, keywords, skills, exclude_terms, locations, remote_from, search_cadence, suggested_json,
                remotive_enabled, remoteok_enabled, himalayas_enabled
         FROM profiles WHERE user_id = ?`,
        [userId]
      );

      let resume = current?.resume ?? '';
      if (input.resume !== undefined) {
        if (typeof input.resume !== 'string') {
          throw new ProfileValidationError('resume must be text');
        }
        resume = input.resume.trim();
        if (resume.length > 50_000) {
          throw new ProfileValidationError('Resume must be 50,000 characters or fewer');
        }
      }

      const titleSource = input.titleTerms !== undefined ? input.titleTerms : input.keywords;
      const titleTerms =
        titleSource !== undefined ? asStringList(titleSource, 'job title', 20) : parseStringArray(current?.keywords);
      const skills =
        input.skills !== undefined ? asStringList(input.skills, 'skill', 30) : parseStringArray(current?.skills);
      const excludeTerms =
        input.excludeTerms !== undefined
          ? asStringList(input.excludeTerms, 'exclude term', 20)
          : parseStringArray(current?.exclude_terms);
      const locations =
        input.locations !== undefined
          ? asStringList(input.locations, 'locations', 8)
          : parseStringArray(current?.locations);
      const remoteFrom =
        input.remoteFrom !== undefined
          ? asStringList(input.remoteFrom, 'remote from', 20)
          : parseStringArray(current?.remote_from);
      const boards = input.boards !== undefined ? parseBoards(input.boards) : null;
      const remoteBoards = parseRemoteBoards(input.remoteBoards, readRemoteBoards(current));
      const searchCadence =
        input.searchCadence !== undefined ? parseCadence(input.searchCadence) : readCadence(current?.search_cadence);

      await run(db, 'BEGIN');
      try {
        await run(
          db,
          `INSERT INTO profiles (
             user_id, resume, keywords, skills, exclude_terms, locations, remote_from, search_cadence,
             remotive_enabled, remoteok_enabled, himalayas_enabled, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET
             resume = excluded.resume,
             keywords = excluded.keywords,
             skills = excluded.skills,
             exclude_terms = excluded.exclude_terms,
             locations = excluded.locations,
             remote_from = excluded.remote_from,
             search_cadence = excluded.search_cadence,
             remotive_enabled = excluded.remotive_enabled,
             remoteok_enabled = excluded.remoteok_enabled,
             himalayas_enabled = excluded.himalayas_enabled,
             updated_at = datetime('now')`,
          [
            userId,
            resume,
            JSON.stringify(titleTerms),
            JSON.stringify(skills),
            JSON.stringify(excludeTerms),
            JSON.stringify(locations),
            JSON.stringify(remoteFrom),
            searchCadence,
            remoteBoards.remotive ? 1 : 0,
            remoteBoards.remoteok ? 1 : 0,
            remoteBoards.himalayas ? 1 : 0,
          ]
        );

        if (boards) {
          await run(db, `DELETE FROM boards WHERE user_id = ?`, [userId]);
          for (const board of boards) {
            await run(
              db,
              `INSERT INTO boards (user_id, source, company_name, board_token, enabled)
               VALUES (?, ?, ?, ?, 1)`,
              [userId, board.source, board.companyName, board.boardToken]
            );
          }
        }

        await run(db, 'COMMIT');
      } catch (err) {
        await run(db, 'ROLLBACK').catch(() => undefined);
        throw err;
      }

      return createProfileService(db).getProfile(userId);
    },

    saveSuggestions: async (userId: number, suggestions: ProfileSuggestions): Promise<void> => {
      const json = JSON.stringify({
        titleTerms: suggestions.titleTerms,
        skills: suggestions.skills,
      });
      await run(
        db,
        `INSERT INTO profiles (user_id, suggested_json)
         VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET suggested_json = excluded.suggested_json`,
        [userId, json]
      );
    },

    listScheduledSearches: async (): Promise<ScheduledSearch[]> => {
      const rows = await all<{ user_id: number; search_cadence: string }>(
        db,
        `SELECT user_id, search_cadence FROM profiles WHERE search_cadence != 'off' ORDER BY user_id`
      );
      return rows.flatMap((row) => {
        const cadence = readCadence(row.search_cadence);
        return cadence === 'off' ? [] : [{ userId: row.user_id, cadence }];
      });
    },

    listUsersWithResume: async (): Promise<number[]> => {
      const rows = await all<{ user_id: number }>(
        db,
        `SELECT user_id FROM profiles WHERE resume IS NOT NULL AND TRIM(resume) != '' ORDER BY user_id`
      );
      return rows.map((row) => row.user_id);
    },

    getGoogleJobsAt: async (userId: number): Promise<string | null> => {
      const row = await get<{ google_jobs_at: string | null }>(
        db,
        `SELECT google_jobs_at FROM profiles WHERE user_id = ?`,
        [userId]
      );
      const value = row?.google_jobs_at?.trim();
      return value || null;
    },

    markGoogleJobsAttempt: async (userId: number, at: string): Promise<void> => {
      const result = await run(db, `UPDATE profiles SET google_jobs_at = ? WHERE user_id = ?`, [at, userId]);
      if (result.changes > 0) return;
      await run(db, `INSERT INTO profiles (user_id, google_jobs_at) VALUES (?, ?)`, [userId, at]);
    },

    getSourceCheckedAt: async (userId: number, source: RemoteBoardId): Promise<string | null> => {
      const row = await get<{ checked_at: string | null }>(
        db,
        `SELECT checked_at FROM source_checks WHERE user_id = ? AND source = ?`,
        [userId, source]
      );
      const value = row?.checked_at?.trim();
      return value || null;
    },

    markSourceChecked: async (userId: number, source: RemoteBoardId, at: string): Promise<void> => {
      await run(
        db,
        `INSERT INTO source_checks (user_id, source, checked_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, source) DO UPDATE SET checked_at = excluded.checked_at`,
        [userId, source, at]
      );
    },
  };
}
