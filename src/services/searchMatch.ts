import { cleanLocation } from '../scraper/html';
import { WORLDWIDE_RESTRICTIONS, remoteFromAnywhere } from '../scraper/remoteLocation';
import { ScrapedJob } from '../scraper/types';

export interface MatchReasons {
  titleTerm: string | null;
  skills: string[];
  location: string | null;
}

export interface MatchCriteria {
  titleTerms: string[];
  skills: string[];
  excludeTerms: string[];
  locations: string[];
  /** Where the user can work from for remote-board roles; empty means no filter. */
  remoteFrom?: string[];
}

export type MatchReject =
  | { rule: 'title' }
  | { rule: 'excluded'; detail: string }
  | { rule: 'location'; detail: string }
  | { rule: 'region'; detail: string };

export interface MatchResult {
  include: boolean;
  score: number;
  reasons: MatchReasons;
  reject: MatchReject | null;
}

/** Location words that count as remote. Hybrid is not one of them. */
const REMOTE_SYNONYMS = ['distributed', 'anywhere', 'work from home', 'wfh', 'remote-first'];

const TITLE_POINTS = 60;
const SKILL_POINTS = 30;
const RECENCY_POINTS = 10;
const RECENCY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const COMPOUND_WINDOW = 4;

interface PreparedText {
  words: Set<string>;
  tokens: Set<string>;
}

function cleanTerms(values: string[]): string[] {
  const terms: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed) terms.push(trimmed);
  }
  return terms;
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function prepare(text: string): PreparedText {
  const list = normalizeWords(text);
  const words = new Set(list);
  const tokens = new Set(list);
  for (let start = 0; start < list.length; start += 1) {
    let joined = list[start];
    const endMax = Math.min(list.length, start + COMPOUND_WINDOW);
    for (let end = start + 1; end < endMax; end += 1) {
      joined += list[end];
      tokens.add(joined);
    }
  }
  return { words, tokens };
}

function termWords(term: string): string[] {
  return normalizeWords(term);
}

/** Title and location: each term word is a prefix of some word, then a spaces-removed pass. */
function matchesPrefix(term: string, prepared: PreparedText): boolean {
  const words = termWords(term);
  if (words.length === 0) return false;
  const eachWord = words.every((word) => {
    for (const token of prepared.tokens) {
      if (token.startsWith(word)) return true;
    }
    return false;
  });
  if (eachWord) return true;
  if (words.length < 2) return false;
  const compact = words.join('');
  for (const token of prepared.tokens) {
    if (token.startsWith(compact)) return true;
  }
  return false;
}

/** Skills: whole words, with adjacent words joined so "front end" equals "frontend". */
function matchesWhole(term: string, prepared: PreparedText): boolean {
  const words = termWords(term);
  if (words.length === 0) return false;
  if (words.every((word) => prepared.words.has(word))) return true;
  return prepared.tokens.has(words.join(''));
}

function firstPrefix(terms: string[], text: string): string | null {
  const prepared = prepare(text);
  for (const term of terms) {
    if (matchesPrefix(term, prepared)) return term;
  }
  return null;
}

function recencyPoints(postedAt: string | undefined, now: number): number {
  if (!postedAt) return 0;
  const posted = Date.parse(postedAt);
  if (Number.isNaN(posted)) return 0;
  const age = now - posted;
  if (age < 0 || age > RECENCY_WINDOW_MS) return 0;
  return RECENCY_POINTS;
}

function rejected(titleTerm: string | null, reject: MatchReject): MatchResult {
  return {
    include: false,
    score: 0,
    reasons: { titleTerm, skills: [], location: null },
    reject,
  };
}

function isRemoteTerm(term: string): boolean {
  return termWords(term).join(' ') === 'remote';
}

function locationMatches(term: string, field: string): boolean {
  const prepared = prepare(field);
  if (matchesPrefix(term, prepared)) return true;
  if (!isRemoteTerm(term)) return false;
  return REMOTE_SYNONYMS.some((synonym) => matchesPrefix(synonym, prepared));
}

function restrictionDetail(job: ScrapedJob): string {
  const field = cleanLocation(job.location);
  if (!field || field === 'Remote') return '';
  if (field.startsWith('Remote · ')) return field.slice('Remote · '.length);
  return field;
}

function remoteFromMatches(terms: string[], job: ScrapedJob): boolean {
  if (terms.length === 0) return true;
  const regions = job.remoteRegions?.map((item) => item.trim()).filter(Boolean);
  const fields =
    regions && regions.length > 0
      ? regions
      : (() => {
          const detail = restrictionDetail(job);
          return detail ? [detail] : [];
        })();
  if (fields.length === 0) return true;
  const combined = prepare(fields.join(' '));
  for (const term of terms) {
    if (matchesPrefix(term, combined)) return true;
    for (const field of fields) {
      if (matchesPrefix(term, prepare(field))) return true;
    }
  }
  return false;
}

export function titleMatches(title: string, titleTerms: string[]): boolean {
  return firstPrefix(cleanTerms(titleTerms), title) !== null;
}

export function matchJob(job: ScrapedJob, criteria: MatchCriteria, now = Date.now()): MatchResult {
  const titleTerms = cleanTerms(criteria.titleTerms);
  const titleTerm = firstPrefix(titleTerms, job.title ?? '');
  if (!titleTerm) return rejected(null, { rule: 'title' });

  const excludeTerms = cleanTerms(criteria.excludeTerms);
  const excludeTerm = firstPrefix(excludeTerms, job.title ?? '');
  if (excludeTerm) return rejected(titleTerm, { rule: 'excluded', detail: excludeTerm });

  const locations = cleanTerms(criteria.locations);
  let location: string | null = null;
  if (locations.length > 0) {
    const field = cleanLocation(job.location);
    if (field) {
      location = locations.find((term) => locationMatches(term, field)) ?? null;
      if (!location) return rejected(titleTerm, { rule: 'location', detail: field });
    }
  }

  const remoteFrom = remoteFromAnywhere(criteria.remoteFrom) ? [] : cleanTerms(criteria.remoteFrom ?? []);
  const structuredRegions = job.remoteRegions?.map((item) => item.trim()).filter(Boolean) ?? [];
  if (
    location &&
    isRemoteTerm(location) &&
    remoteFrom.length > 0 &&
    structuredRegions.length > 0 &&
    !(structuredRegions.length === 1 && WORLDWIDE_RESTRICTIONS.has(structuredRegions[0].toLowerCase()))
  ) {
    if (!remoteFromMatches(remoteFrom, job)) {
      const detail = restrictionDetail(job) || structuredRegions.join(', ') || 'restricted region';
      return rejected(titleTerm, { rule: 'region', detail });
    }
  }

  const skills = cleanTerms(criteria.skills);
  const description = prepare(job.description ?? '');
  const found = skills.filter((skill) => matchesWhole(skill, description));
  const skillPoints = skills.length === 0 ? 0 : Math.round((SKILL_POINTS * found.length) / skills.length);
  const score = TITLE_POINTS + skillPoints + recencyPoints(job.postedAt, now);

  return {
    include: true,
    score,
    reasons: { titleTerm, skills: found, location },
    reject: null,
  };
}
