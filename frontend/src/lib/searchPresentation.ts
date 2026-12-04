import type { FitLevel, JobStatus, MatchReasons, SearchRun, SourceSummary } from './api';

export interface SearchStatusCopy {
  message: string;
  linkLabel: string | null;
  link: 'profile' | null;
}

export function parseTimestamp(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw;
  const time = Date.parse(normalized);
  return Number.isNaN(time) ? null : time;
}

export function formatWhen(iso: string | null, createdAt: string): string {
  const time = parseTimestamp(iso || createdAt);
  if (time === null) return iso || createdAt || '';
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (days < 1) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days}d ago`;
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatAge(iso: string | null, createdAt: string): string {
  const time = parseTimestamp(iso || createdAt);
  if (time === null) return '';
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 14) return `${days}d`;
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatAgo(raw: string | null | undefined): string {
  const time = parseTimestamp(raw);
  if (time === null) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Roles saved during a search are created at or after the queue row that started it. */
export function isFromLatestSearch(createdAt: string, searchCreatedAt: string | null | undefined): boolean {
  const created = parseTimestamp(createdAt);
  const search = parseTimestamp(searchCreatedAt);
  if (created === null || search === null) return false;
  return created >= search;
}

export function fitLabel(level: FitLevel): string {
  if (level === 5) return 'Excellent fit';
  if (level === 4) return 'Strong fit';
  if (level === 3) return 'Possible fit';
  if (level === 2) return 'Long shot';
  return 'Not a fit';
}

export const FIT_ACCOUNT_MESSAGE =
  'Fit checks are paused: the OpenRouter key was rejected. Update it and they will resume.';

export const FIT_RETRY_MESSAGE = "Couldn't check this role. It will be tried again tomorrow.";

export function fitFailureMessage(failure: 'account' | 'transient' | null): string {
  return failure === 'account' ? FIT_ACCOUNT_MESSAGE : FIT_RETRY_MESSAGE;
}

export function formatMatchReason(reasons: MatchReasons | null): string | null {
  if (!reasons) return null;
  const parts: string[] = [];
  if (reasons.titleTerm) parts.push(reasons.titleTerm);
  if (reasons.skills.length > 0) parts.push(reasons.skills.join(', '));
  if (reasons.location) parts.push(reasons.location);
  if (parts.length === 0) return null;
  return `Matched: ${parts.join(' · ')}`;
}

export function sourceLabel(value: string | null): string {
  switch (value) {
    case 'greenhouse':
      return 'Greenhouse';
    case 'lever':
      return 'Lever';
    case 'ashby':
      return 'Ashby';
    case 'adzuna':
      return 'Adzuna';
    case 'linkedin':
      return 'LinkedIn';
    case 'indeed':
      return 'Indeed';
    case 'manual':
      return 'Pasted';
    default:
      return value || 'Added';
  }
}

export function statusLabel(value: JobStatus): string {
  if (value === 'saved') return 'Saved';
  if (value === 'applied') return 'Applied';
  if (value === 'passed') return 'Passed';
  return 'New';
}

export function companyName(row: SourceSummary): string {
  if (row.company.trim()) return row.company.trim();
  const [kind, ...rest] = row.source.split(':');
  const token = rest.join(':').trim();
  if (token) return token.charAt(0).toUpperCase() + token.slice(1);
  if (kind === 'adzuna') return 'Adzuna';
  if (!kind || kind === 'unknown') return 'Unknown company';
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

export function sourceDetail(row: SourceSummary): string {
  const name = companyName(row);
  if (row.errors > 0 && row.fetched === 0 && row.added === 0) {
    return `${name} — couldn't load (check the board name in Profile)`;
  }
  const matched = row.matched === null ? '' : `, matched ${row.matched}`;
  const added = row.added === 1 ? '1 new' : `${row.added} new`;
  return `${name} — checked ${row.fetched}${matched}, ${added}`;
}

export function publicError(message: string | null): string | null {
  if (!message) return null;
  if (/[A-Z][A-Z0-9]*_[A-Z0-9_]+/.test(message)) {
    return 'Something went wrong. Check Profile and try again.';
  }
  return message;
}

export function visibleSearchNote(note: string): boolean {
  if (/[A-Z][A-Z0-9]*_[A-Z0-9_]+/.test(note)) return false;
  if (/\b(fetched|skipped|api key)\b/i.test(note)) return false;
  return true;
}

export function describeSearch(options: {
  run: SearchRun | null;
  searching: boolean;
  queued: boolean;
  ready: boolean | null;
  companyCount: number;
}): SearchStatusCopy {
  if (options.searching) {
    const count = options.companyCount;
    const message =
      count > 1 ? `Searching ${count} companies…` : count === 1 ? 'Searching 1 company…' : 'Searching…';
    return { message, linkLabel: null, link: null };
  }
  if (options.queued) {
    return { message: 'Search queued.', linkLabel: null, link: null };
  }
  if (options.ready === false) {
    return {
      message: 'Add job titles and company boards in',
      linkLabel: 'Profile',
      link: 'profile',
    };
  }
  const run = options.run;
  if (!run || (run.summaries.length === 0 && run.notes.length === 0)) {
    return { message: 'No search yet.', linkLabel: null, link: null };
  }

  const added = run.summaries.reduce((sum, row) => sum + row.added, 0);
  if (added > 0) {
    const ago = formatAgo(run.createdAt);
    const roles = added === 1 ? '1 new role' : `${added} new roles`;
    const when = ago ? `Last search ${ago}` : 'Last search';
    return { message: `${when} · ${roles}`, linkLabel: null, link: null };
  }

  const matchedKnown = run.summaries.some((row) => row.matched !== null);
  const matched = run.summaries.reduce((sum, row) => sum + (row.matched ?? 0), 0);
  if (matchedKnown && matched === 0) {
    return {
      message: 'Nothing matched your job titles.',
      linkLabel: 'Update search settings',
      link: 'profile',
    };
  }

  const checkedRows = run.summaries.filter((row) => row.fetched > 0);
  const checked = checkedRows.reduce((sum, row) => sum + row.fetched, 0);
  if (checked > 0 && checkedRows.length === 1) {
    return {
      message: `No new roles. ${checked} checked at ${companyName(checkedRows[0])}.`,
      linkLabel: null,
      link: null,
    };
  }
  if (checked > 0) {
    return {
      message: `No new roles. ${checked} checked across ${checkedRows.length} companies.`,
      linkLabel: null,
      link: null,
    };
  }
  if (run.summaries.some((row) => row.errors > 0)) {
    return { message: "Couldn't load your boards.", linkLabel: 'Check Profile', link: 'profile' };
  }
  return { message: 'No new roles.', linkLabel: null, link: null };
}
