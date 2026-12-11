import type { FitLevel, JobStatus, MatchReasons, SearchProgress, SearchRun, SourceSummary } from './api';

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

/** Followed credit line required by Remotive, Remote OK, and Himalayas. */
export function sourceAttribution(source: string | null): string | null {
  if (source === 'remotive') return 'via Remotive';
  if (source === 'remoteok') return 'via Remote OK';
  if (source === 'himalayas') return 'via Himalayas';
  return null;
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
    case 'remotive':
      return 'Remotive';
    case 'remoteok':
      return 'RemoteOK';
    case 'himalayas':
      return 'Himalayas';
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

function isCompanyBoard(source: string): boolean {
  const kind = source.split(':')[0];
  return kind === 'greenhouse' || kind === 'lever' || kind === 'ashby';
}

export function sourceFailure(row: SourceSummary): string {
  const reason = (publicError(row.errorMessage) ?? 'the request failed').replace(/\.$/, '');
  const hint = isCompanyBoard(row.source) ? ' Check the board name in Profile.' : '';
  return `${companyName(row)} couldn't be loaded: ${reason}.${hint}`;
}

export function sourceDetail(row: SourceSummary): string {
  const name = companyName(row);
  if (row.errors > 0 && row.fetched === 0 && row.added === 0) {
    const hint = isCompanyBoard(row.source) ? "couldn't load (check the board name in Profile)" : "couldn't load";
    return `${name} — ${hint}`;
  }
  const matched = row.matched === null ? '' : `, matched ${row.matched}`;
  const added = row.added === 1 ? '1 new' : `${row.added} new`;
  return `${name} — checked ${row.fetched}${matched}, ${added}`;
}

function remoteOnly(locations: string[]): boolean {
  const terms = locations.map((term) => term.trim()).filter(Boolean);
  return terms.length > 0 && terms.every((term) => term.toLowerCase() === 'remote');
}

export function sourceSummaryLine(row: SourceSummary, locations: string[]): string {
  const name = companyName(row);
  if (row.errors > 0 && row.fetched === 0 && row.added === 0) return sourceFailure(row);
  if (
    row.droppedTitle === null ||
    row.droppedExcluded === null ||
    row.droppedLocation === null ||
    row.droppedRegion === null ||
    row.dismissed === null ||
    row.overCap === null ||
    row.saveErrors === null
  ) {
    return sourceDetail(row);
  }
  const parts = [`${row.fetched} checked`];
  if (row.droppedTitle > 0) parts.push(`${row.droppedTitle} not your titles`);
  if (row.droppedExcluded > 0) parts.push(`${row.droppedExcluded} excluded`);
  if (row.droppedLocation > 0) parts.push(`${row.droppedLocation} ${remoteOnly(locations) ? 'not remote' : 'not your location'}`);
  if (row.droppedRegion > 0) parts.push(`${row.droppedRegion} not open to your region`);
  if (row.alreadyHad > 0) parts.push(`${row.alreadyHad} already in your list`);
  if (row.dismissed > 0) parts.push(`${row.dismissed} dismissed`);
  if (row.overCap > 0) parts.push(`${row.overCap} past the save limit`);
  if (row.saveErrors > 0) parts.push(`${row.saveErrors} couldn't save`);
  parts.push(`${row.added} new`);
  return `${name} — ${parts.join(' · ')}`;
}

export function publicError(message: string | null): string | null {
  if (!message) return null;
  if (/[A-Z][A-Z0-9]*_[A-Z0-9_]+/.test(message)) {
    return 'Something went wrong. Check Profile and try again.';
  }
  return message;
}

export interface RunDetail {
  text: string;
  error: boolean;
}

export interface RunExplanation {
  headline: string;
  headlineError: boolean;
  details: RunDetail[];
}

function countsKnown(run: SearchRun): boolean {
  return (
    run.summaries.length > 0 &&
    run.summaries.every(
      (row) =>
        row.droppedTitle !== null &&
        row.droppedExcluded !== null &&
        row.droppedLocation !== null &&
        row.droppedRegion !== null &&
        row.dismissed !== null &&
        row.overCap !== null &&
        row.saveErrors !== null
    )
  );
}

function total(run: SearchRun, field: 'fetched' | 'added' | 'alreadyHad'): number {
  return run.summaries.reduce((sum, row) => sum + row[field], 0);
}

function knownTotal(
  run: SearchRun,
  field:
    | 'droppedTitle'
    | 'droppedExcluded'
    | 'droppedLocation'
    | 'droppedRegion'
    | 'dismissed'
    | 'overCap'
    | 'saveErrors'
): number {
  return run.summaries.reduce((sum, row) => sum + (row[field] ?? 0), 0);
}

function successHeadline(run: SearchRun): string {
  const added = total(run, 'added');
  const lead = added === 1 ? '1 new role' : `${added} new roles`;
  const parts = run.summaries
    .filter((row) => row.added > 0)
    .map((row) => `${row.added} from ${companyName(row)}`);
  return `${lead}: ${parts.join(', ')}.`;
}

function locationPhrase(locations: string[]): string {
  const terms = locations.map((term) => term.trim()).filter(Boolean);
  if (terms.length === 1) return `your location "${terms[0]}"`;
  if (terms.length > 1) return `your locations ${terms.map((term) => `"${term}"`).join(' or ')}`;
  return 'your location';
}

function locationSamples(run: SearchRun): string {
  const seen = new Set<string>();
  const samples: string[] = [];
  for (const row of run.summaries) {
    for (const miss of row.nearMisses) {
      if (miss.reason !== 'location') continue;
      const detail = miss.detail.trim();
      if (!detail || seen.has(detail)) continue;
      seen.add(detail);
      samples.push(detail);
    }
  }
  if (samples.length === 0) return '';
  if (samples.length === 1) return ` (they say ${samples[0]})`;
  if (samples.length === 2) return ` (they say ${samples[0]} or ${samples[1]})`;
  const tail = samples.length > 3 ? 'others' : samples[2];
  return ` (they say ${samples[0]}, ${samples[1]}, or ${tail})`;
}

function locationHeadline(run: SearchRun): string {
  const dropped = knownTotal(run, 'droppedLocation');
  const roles = dropped === 1 ? '1 role' : `${dropped} roles`;
  return `No new roles. ${roles} matched your titles but not ${locationPhrase(run.locations)}${locationSamples(run)}.`;
}

function shareableNote(note: string): string | null {
  if (/^Adzuna skipped:/i.test(note)) return note;
  if (/[A-Z][A-Z0-9]*_[A-Z0-9_]+/.test(note)) return null;
  return note;
}

export function explainRun(run: SearchRun | null): RunExplanation {
  if (!run || (run.summaries.length === 0 && run.notes.length === 0)) {
    return { headline: 'No search yet.', headlineError: false, details: [] };
  }

  const known = countsKnown(run);
  const added = total(run, 'added');
  const fetched = total(run, 'fetched');
  const droppedTitle = knownTotal(run, 'droppedTitle');
  const droppedExcluded = knownTotal(run, 'droppedExcluded');
  const droppedLocation = knownTotal(run, 'droppedLocation');
  const alreadyHad = total(run, 'alreadyHad');
  const dismissed = knownTotal(run, 'dismissed');
  const overCap = knownTotal(run, 'overCap');
  const saveErrors = knownTotal(run, 'saveErrors');
  const failures = run.summaries.filter((row) => row.errors > 0 && row.fetched === 0);
  const failureLines = failures.map(sourceFailure);

  let headline = 'No new roles.';
  let headlineError = false;
  if (added > 0) {
    headline = successHeadline(run);
  } else if (known && fetched > 0 && droppedTitle === fetched) {
    headline = `No new roles. None of the ${fetched} roles checked matched your job titles.`;
  } else if (
    known &&
    droppedLocation > 0 &&
    droppedExcluded === 0 &&
    alreadyHad === 0 &&
    dismissed === 0 &&
    overCap === 0 &&
    saveErrors === 0
  ) {
    headline = locationHeadline(run);
  } else if (
    known &&
    alreadyHad > 0 &&
    droppedExcluded === 0 &&
    dismissed === 0 &&
    overCap === 0 &&
    saveErrors === 0
  ) {
    const noun = alreadyHad === 1 ? 'match is' : 'matches are';
    headline = `No new roles. The ${alreadyHad} ${noun} already in your list.`;
  } else if (failureLines.length > 0 && added === 0 && fetched === 0) {
    headline = failureLines[0];
    headlineError = true;
  } else if (run.summaries.length === 0) {
    const noSources = run.notes.find((note) => note.startsWith('No sources were searched'));
    headline = noSources ?? 'No new roles.';
  }

  const details: RunDetail[] = [];
  const push = (text: string, error: boolean): void => {
    if (details.length >= 6) return;
    if (text === headline) return;
    if (details.some((detail) => detail.text === text)) return;
    details.push({ text, error });
  };

  if (known && headline.startsWith('No new roles. The ') && droppedLocation > 0) {
    const dropped = knownTotal(run, 'droppedLocation');
    const roles = dropped === 1 ? '1 role' : `${dropped} roles`;
    push(`${roles} matched your titles but not ${locationPhrase(run.locations)}${locationSamples(run)}.`, false);
  }
  failureLines.forEach((line) => push(line, true));
  for (const note of run.notes) {
    const text = shareableNote(note);
    if (!text) continue;
    if (text === headline) continue;
    const skipped = /\bskipped\b/i.test(text);
    if (!skipped && text.startsWith('No sources were searched')) continue;
    push(text, false);
  }

  return { headline, headlineError, details };
}

function formatStatusAgo(raw: string | null | undefined): string {
  const time = parseTimestamp(raw);
  if (time === null) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 min ago' : `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function describeSearch(options: {
  run: SearchRun | null;
  searching: boolean;
  queued: boolean;
  ready: boolean | null;
  progress: SearchProgress | null;
}): SearchStatusCopy {
  if (options.searching) {
    const progress = options.progress;
    if (progress) {
      return {
        message: `Searching ${progress.source} (${progress.index} of ${progress.total})…`,
        linkLabel: null,
        link: null,
      };
    }
    return { message: 'Searching…', linkLabel: null, link: null };
  }
  if (options.queued) {
    return { message: 'Search queued.', linkLabel: null, link: null };
  }
  if (options.ready === false) {
    return {
      message: 'Add job titles and a job source in',
      linkLabel: 'Profile',
      link: 'profile',
    };
  }
  const run = options.run;
  if (!run || (run.summaries.length === 0 && run.notes.length === 0)) {
    return { message: 'No search yet.', linkLabel: null, link: null };
  }

  const added = run.summaries.reduce((sum, row) => sum + row.added, 0);
  const ago = formatStatusAgo(run.createdAt);
  const when = ago ? `Last search ${ago}` : 'Last search';
  const outcome = added > 0 ? `${added} new` : 'no new roles';
  return { message: `${when} · ${outcome}`, linkLabel: null, link: null };
}
