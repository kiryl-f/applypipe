import axios, { AxiosInstance } from 'axios';
import { jobSourceHeaders } from '../scraper/userAgent.js';
import { BoardSource, ProbeTarget, probeTargets } from './boardLookup.js';
import { matchJob } from './searchMatch.js';

const LOOKUP_TIMEOUT_MS = 5_000;
const LOOKUP_LIMIT = 10;
const LOOKUP_WINDOW_MS = 60_000;

const BOARD_LABELS: Record<BoardSource, string> = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
};

export const NOT_FOUND_MESSAGE =
  'Not found on Greenhouse, Lever or Ashby. Paste the careers page URL instead.';

export class BoardLookupError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'BoardLookupError';
    this.status = status;
  }
}

export interface BoardLookupHit {
  source: BoardSource;
  token: string;
  openRoles: number;
  titleMatches: number;
}

export interface BoardLookupResult {
  boards: BoardLookupHit[];
  message: string | null;
}

export interface BoardLookupClient {
  get(
    url: string,
    config: {
      timeout: number;
      headers: { Accept: string; 'User-Agent': string };
      validateStatus: () => boolean;
    }
  ): Promise<{ status: number; data: unknown }>;
}

export function createLookupRateLimit(now: () => number = Date.now) {
  const hits = new Map<number, number[]>();
  return {
    allow(userId: number): boolean {
      const at = now();
      const recent = (hits.get(userId) ?? []).filter((time) => at - time < LOOKUP_WINDOW_MS);
      if (recent.length >= LOOKUP_LIMIT) {
        hits.set(userId, recent);
        return false;
      }
      recent.push(at);
      hits.set(userId, recent);
      return true;
    },
  };
}

function titlesFrom(source: BoardSource, data: unknown): string[] | null {
  if (source === 'lever') {
    if (!Array.isArray(data)) return null;
    return data.map((item) => {
      const row = (item ?? {}) as { text?: unknown };
      return typeof row.text === 'string' ? row.text : '';
    });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const jobs = (data as { jobs?: unknown }).jobs;
  if (!Array.isArray(jobs)) return null;
  return jobs.map((item) => {
    const row = (item ?? {}) as { title?: unknown };
    return typeof row.title === 'string' ? row.title : '';
  });
}

function countTitleMatches(titles: string[], titleTerms: string[]): number {
  return titles.filter((title) => {
    if (!title.trim()) return false;
    return matchJob(
      { title, url: 'https://example.com/lookup' },
      { titleTerms, skills: [], excludeTerms: [], locations: [] }
    ).include;
  }).length;
}

type ProbeOutcome =
  | { kind: 'hit'; hit: BoardLookupHit }
  | { kind: 'miss' }
  | { kind: 'fail'; source: BoardSource };

async function probe(client: BoardLookupClient, target: ProbeTarget, titleTerms: string[]): Promise<ProbeOutcome> {
  try {
    const res = await client.get(target.url, {
      timeout: LOOKUP_TIMEOUT_MS,
      headers: jobSourceHeaders(),
      validateStatus: () => true,
    });
    if (res.status === 404) return { kind: 'miss' };
    if (res.status < 200 || res.status >= 300) return { kind: 'fail', source: target.source };
    const titles = titlesFrom(target.source, res.data);
    if (!titles) return { kind: 'miss' };
    return {
      kind: 'hit',
      hit: {
        source: target.source,
        token: target.token,
        openRoles: titles.length,
        titleMatches: countTitleMatches(titles, titleTerms),
      },
    };
  } catch {
    return { kind: 'fail', source: target.source };
  }
}

function unreachableMessage(sources: BoardSource[]): string {
  const names = sources.map((source) => BOARD_LABELS[source]);
  if (names.length === 1) return `Couldn't reach ${names[0]}; try again later.`;
  return `Couldn't reach ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}; try again later.`;
}

function isNotFound(outcomes: ProbeOutcome[]): boolean {
  return outcomes.every((outcome) => {
    if (outcome.kind === 'miss') return true;
    if (outcome.kind === 'hit' && outcome.hit.openRoles === 0) return true;
    return false;
  });
}

function dropEmptyWhenBusier(boards: BoardLookupHit[]): BoardLookupHit[] {
  if (!boards.some((hit) => hit.openRoles > 0)) return boards;
  return boards.filter((hit) => hit.openRoles > 0);
}

export interface BoardLookupService {
  lookup(userId: number, query: unknown, titleTerms: string[]): Promise<BoardLookupResult>;
}

export function createBoardLookupService(
  client: BoardLookupClient | AxiosInstance = axios,
  options: { now?: () => number } = {}
): BoardLookupService {
  const http = client as BoardLookupClient;
  const limit = createLookupRateLimit(options.now);

  return {
    async lookup(userId: number, query: unknown, titleTerms: string[]): Promise<BoardLookupResult> {
      if (!limit.allow(userId)) {
        throw new BoardLookupError('Too many lookups. Try again in a minute.', 429);
      }
      if (typeof query !== 'string' || !query.trim()) {
        throw new BoardLookupError('Enter a company name or careers page URL.', 400);
      }
      const trimmed = query.trim();
      if (trimmed.length > 200) {
        throw new BoardLookupError('Company name must be 200 characters or fewer.', 400);
      }

      const targets = probeTargets(trimmed);
      if (!targets || targets.length === 0) {
        return { boards: [], message: NOT_FOUND_MESSAGE };
      }

      const outcomes = await Promise.all(targets.map((target) => probe(http, target, titleTerms)));
      const failedSources = [
        ...new Set(outcomes.filter((outcome) => outcome.kind === 'fail').map((outcome) => outcome.source)),
      ];
      let boards = outcomes
        .filter((outcome): outcome is { kind: 'hit'; hit: BoardLookupHit } => outcome.kind === 'hit')
        .map((outcome) => outcome.hit);
      boards = dropEmptyWhenBusier(boards);

      const unreachable = failedSources.length > 0 ? unreachableMessage(failedSources) : null;
      if (boards.length === 0) {
        if (unreachable && !isNotFound(outcomes)) {
          return { boards: [], message: unreachable };
        }
        return { boards: [], message: NOT_FOUND_MESSAGE };
      }
      return { boards, message: unreachable };
    },
  };
}