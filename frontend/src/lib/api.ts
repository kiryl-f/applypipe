import axios, { type AxiosError } from 'axios';

export interface User {
  id: number;
  username: string;
  expiresAt?: string;
}

export type JobStatus = 'new' | 'saved' | 'applied' | 'passed';

export interface Job {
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

export interface JobCvPreview {
  score: number;
  chunk: { heading: string | null; text: string };
}

export type CvMatchReadiness = 'off' | 'no-cv' | 'building' | 'ready';

export interface CvListState {
  state: CvMatchReadiness;
  embedded: number;
  total: number;
  model: string;
}

export interface CvRoleChunk {
  index: number;
  heading: string | null;
  text: string;
  score: number;
}

export interface CvRoleMatchResponse {
  state: CvMatchReadiness;
  model: string;
  match: { score: number; chunks: CvRoleChunk[] } | null;
}

export type FitLevel = 1 | 2 | 3 | 4 | 5;
export type FitState = 'none' | 'pending' | 'done' | 'failed';
export type FitFailure = 'account' | 'transient';

export interface JobFit {
  level: FitLevel;
  summary: string;
  strengths: string[];
  gaps: string[];
  checkedAt: string;
}

export interface MatchReasons {
  titleTerm: string | null;
  skills: string[];
  location: string | null;
}

export interface JobFacets {
  companies: string[];
  locations: string[];
  sources: string[];
}

export interface StatusCounts {
  new: number;
  saved: number;
  applied: number;
  passed: number;
}

export interface JobList {
  jobs: Job[];
  count: number;
  matched: number;
  total: number;
  truncated: boolean;
  counts: StatusCounts;
  facets: JobFacets;
  cvMatch: CvListState;
}

export interface JobQuery {
  q?: string;
  company?: string;
  location?: string;
  source?: string;
  status?: string;
  hasLetter?: string;
  postedWithinDays?: number;
  fit?: 'unchecked';
  minFit?: 2 | 3 | 4 | 5;
  sort?: 'cv';
}

export interface JobEnqueueInput {
  title: string;
  url: string;
  company?: string;
  description?: string;
  location?: string;
}

export type SearchCadence = 'off' | '30m' | 'daily';

export type BoardSource = 'greenhouse' | 'lever' | 'ashby';

export interface RemoteBoards {
  remotive: boolean;
  remoteok: boolean;
  himalayas: boolean;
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

export interface BoardInput {
  source: BoardSource;
  companyName: string;
  boardToken: string;
}

export interface Profile {
  resume: string;
  titleTerms: string[];
  skills: string[];
  excludeTerms: string[];
  locations: string[];
  remoteFrom: string[];
  boards: BoardInput[];
  remoteBoards: RemoteBoards;
  searchCadence: SearchCadence;
  configured: boolean;
  aiAvailable: boolean;
  fitAccountError: boolean;
  suggested: ProfileSuggestions | null;
}

export interface ProfileSuggestions {
  titleTerms: string[];
  skills: string[];
}

export interface NearMiss {
  title: string;
  reason: 'location' | 'excluded' | 'region';
  detail: string;
}

export interface SourceSummary {
  source: string;
  company: string;
  fetched: number;
  /** Null when the stored run predates title matching. */
  matched: number | null;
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

export interface SearchRun {
  summaries: SourceSummary[];
  notes: string[];
  locations: string[];
  createdAt: string;
}

export interface SearchProgress {
  step: 'fetching' | 'matching' | 'saving';
  source: string;
  index: number;
  total: number;
  summaries: SourceSummary[];
  locations: string[];
}

export interface QueueTask {
  id: number;
  type: string;
  jobId: number | null;
  status: string;
}

export interface QueueError {
  id: number;
  errorMessage: string;
  createdAt: string;
}

export interface QueueSummary {
  pending: number;
  retrying: number;
  processing: number;
  failed: number;
  recentErrors: QueueError[];
  tasks: QueueTask[];
  lastSearch: SearchRun | null;
  searchProgress: SearchProgress | null;
}

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

/**
 * Register a callback invoked whenever the backend responds with 401,
 * so the app can reset session state cleanly.
 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

const client = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: { Accept: 'application/json' },
});

client.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    if (error.response?.status === 401 && unauthorizedHandler) {
      unauthorizedHandler();
    }
    return Promise.reject(error);
  },
);

function extractErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data;
    if (typeof data === 'object' && data !== null && 'error' in data) {
      const message = (data as { error: unknown }).error;
      if (typeof message === 'string' && message.trim().length > 0) {
        return message;
      }
    }
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function normalizeStatus(value: unknown): JobStatus {
  if (value === 'saved' || value === 'applied' || value === 'passed' || value === 'new') return value;
  return 'new';
}

function normalizeJob(raw: unknown): Job {
  const record = (raw ?? {}) as Record<string, unknown>;

  return {
    id: Number(record.id),
    title: readString(record.title) ?? '',
    company: readString(record.company),
    url: readString(record.url) ?? '',
    description: readString(record.description),
    coverLetter: readString(record.cover_letter) ?? readString(record.coverLetter),
    createdAt: readString(record.created_at) ?? readString(record.createdAt) ?? '',
    location: readString(record.location),
    source: readString(record.source),
    externalId: readString(record.external_id) ?? readString(record.externalId),
    postedAt: readString(record.posted_at) ?? readString(record.postedAt),
    status: normalizeStatus(record.status),
    matchScore: readCount(record.match_score ?? record.matchScore),
    matchReasons: normalizeMatchReasons(record.match_reasons ?? record.matchReasons),
    notes: readString(record.notes) ?? '',
    appliedAt: readString(record.applied_at) ?? readString(record.appliedAt),
    fit: normalizeFit(record.fit),
    fitState: normalizeFitState(record.fitState, record.fit),
    fitFailure: normalizeFitFailure(record.fitFailure),
    cvMatch: Object.prototype.hasOwnProperty.call(record, 'cvMatch') ? normalizeJobCv(record.cvMatch) : undefined,
  };
}

function normalizeJobCv(raw: unknown): JobCvPreview | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const score = Number(record.score);
  const chunk = record.chunk;
  if (!Number.isFinite(score) || !chunk || typeof chunk !== 'object') return null;
  const body = chunk as Record<string, unknown>;
  return {
    score,
    chunk: {
      heading: readString(body.heading),
      text: readString(body.text) ?? '',
    },
  };
}

function normalizeCvState(raw: unknown): CvListState {
  const record = (raw ?? {}) as Record<string, unknown>;
  const state = record.state;
  return {
    state: state === 'no-cv' || state === 'building' || state === 'ready' ? state : 'off',
    embedded: readCount(record.embedded),
    total: readCount(record.total),
    model: readString(record.model) ?? '',
  };
}

function normalizeFitState(value: unknown, fit: unknown): FitState {
  if (value === 'none' || value === 'pending' || value === 'done' || value === 'failed') return value;
  return fit ? 'done' : 'none';
}

function normalizeFitFailure(value: unknown): FitFailure | null {
  if (value === 'account' || value === 'transient') return value;
  return null;
}

function readFitLevel(value: unknown): FitLevel | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^[1-5]$/.test(value.trim()) ? Number(value) : Number.NaN;
  if (numeric === 1 || numeric === 2 || numeric === 3 || numeric === 4 || numeric === 5) return numeric;
  return null;
}

function normalizeFit(raw: unknown): JobFit | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const level = readFitLevel(record.level);
  if (level === null) return null;
  const summary = readString(record.summary)?.trim() ?? '';
  if (!summary) return null;
  return {
    level,
    summary,
    strengths: readStringList(record.strengths),
    gaps: readStringList(record.gaps),
    checkedAt: readString(record.checkedAt) ?? readString(record.checked_at) ?? '',
  };
}

function normalizeMatchReasons(raw: unknown): MatchReasons | null {
  let value = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      value = JSON.parse(trimmed) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const titleTerm = readString(record.titleTerm) ?? readString(record.title_term);
  const location = readString(record.location);
  const skills = readStringList(record.skills);
  const reasons: MatchReasons = {
    titleTerm: titleTerm?.trim() || null,
    skills,
    location: location?.trim() || null,
  };
  if (!reasons.titleTerm && reasons.skills.length === 0 && !reasons.location) return null;
  return reasons;
}

function normalizeFacets(raw: unknown): JobFacets {
  const record = (raw ?? {}) as Record<string, unknown>;
  const list = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return {
    companies: list(record.companies),
    locations: list(record.locations),
    sources: list(record.sources),
  };
}

export async function fetchCurrentUser(): Promise<User | null> {
  try {
    const { data } = await client.get<{ user: User }>('/auth/me');
    return data.user ?? null;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      return null;
    }
    throw new Error(extractErrorMessage(error, 'Failed to check session'));
  }
}

export async function fetchNeedsSetup(): Promise<boolean> {
  try {
    const { data } = await client.get<{ needsSetup?: boolean }>('/auth/setup');
    return data.needsSetup === true;
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to check setup'));
  }
}

export async function setupAccount(username: string, password: string): Promise<User> {
  try {
    const { data } = await client.post<{ user: User }>('/auth/setup', {
      username,
      password,
    });
    return data.user;
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to create account'));
  }
}

export async function login(username: string, password: string): Promise<User> {
  try {
    const { data } = await client.post<{ user: User }>('/auth/login', {
      username,
      password,
    });
    return data.user;
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Login failed'));
  }
}

export async function logout(): Promise<void> {
  try {
    await client.post('/auth/logout');
  } catch (error) {
    // A 401 means the session is already gone — treat as a successful logout.
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      return;
    }
    throw new Error(extractErrorMessage(error, 'Logout failed'));
  }
}

export async function fetchJobs(query: JobQuery = {}): Promise<JobList> {
  try {
    const { data } = await client.get<Record<string, unknown>>('/jobs', {
      params: query,
    });
    const list = Array.isArray(data.jobs) ? data.jobs : [];
    return {
      jobs: list.map(normalizeJob),
      count: readCount(data.count),
      matched: readCount(data.matched ?? data.count),
      total: readCount(data.total ?? data.count),
      truncated: data.truncated === true,
      counts: normalizeCounts(data.counts),
      facets: normalizeFacets(data.facets),
      cvMatch: normalizeCvState(data.cvMatch),
    };
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to load jobs'));
  }
}

export async function fetchCvMatch(id: number): Promise<CvRoleMatchResponse> {
  try {
    const { data } = await client.get<Record<string, unknown>>(`/jobs/${id}/cv-match`);
    const state = data.state;
    const match = data.match;
    return {
      state: state === 'no-cv' || state === 'building' || state === 'ready' ? state : 'off',
      model: readString(data.model) ?? '',
      match: normalizeRoleMatch(match),
    };
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to match CV'));
  }
}

function normalizeRoleMatch(raw: unknown): CvRoleMatchResponse['match'] {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const score = Number(record.score);
  if (!Number.isFinite(score) || !Array.isArray(record.chunks)) return null;
  const chunks: CvRoleChunk[] = [];
  for (const item of record.chunks) {
    if (!item || typeof item !== 'object') continue;
    const chunk = item as Record<string, unknown>;
    const chunkScore = Number(chunk.score);
    const index = Number(chunk.index);
    if (!Number.isFinite(chunkScore) || !Number.isInteger(index)) continue;
    chunks.push({
      index,
      heading: readString(chunk.heading),
      text: readString(chunk.text) ?? '',
      score: chunkScore,
    });
  }
  return { score, chunks };
}

export async function fetchJob(id: number): Promise<Job> {
  try {
    const { data } = await client.get<{ job?: unknown }>(`/jobs/${id}`);
    return normalizeJob(data.job);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to load job'));
  }
}

export async function createJob(input: JobEnqueueInput): Promise<Job> {
  try {
    const { data } = await client.post<{ job?: unknown }>('/jobs', {
      title: input.title.trim(),
      url: input.url.trim(),
      company: input.company?.trim() || undefined,
      description: input.description?.trim() || undefined,
      location: input.location?.trim() || undefined,
    });
    return normalizeJob(data.job);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to save job'));
  }
}

function readCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

function normalizeCounts(raw: unknown): StatusCounts {
  const record = (raw ?? {}) as Record<string, unknown>;
  return {
    new: readCount(record.new),
    saved: readCount(record.saved),
    applied: readCount(record.applied),
    passed: readCount(record.passed),
  };
}

function normalizeTasks(raw: unknown): QueueTask[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const row = (item ?? {}) as Record<string, unknown>;
    const jobId = Number(row.jobId);
    return {
      id: readCount(row.id),
      type: typeof row.type === 'string' ? row.type : 'legacy',
      jobId: Number.isInteger(jobId) ? jobId : null,
      status: typeof row.status === 'string' ? row.status : '',
    };
  });
}

function optionalCount(row: Record<string, unknown>, key: string): number | null {
  if (!(key in row) || row[key] === null || row[key] === undefined) return null;
  return readCount(row[key]);
}

function normalizeNearMisses(value: unknown): NearMiss[] {
  if (!Array.isArray(value)) return [];
  const misses: NearMiss[] = [];
  for (const item of value) {
    const row = (item ?? {}) as Record<string, unknown>;
    const reason =
      row.reason === 'location' || row.reason === 'excluded' || row.reason === 'region' ? row.reason : null;
    const title = readString(row.title)?.trim() ?? '';
    const detail = readString(row.detail)?.trim() ?? '';
    if (!reason || !title || !detail) continue;
    misses.push({ title, reason, detail });
  }
  return misses;
}

function normalizeSourceSummary(item: unknown): SourceSummary {
  const row = (item ?? {}) as Record<string, unknown>;
  const company = readString(row.company)?.trim() ?? '';
  const errorMessage = readString(row.errorMessage) ?? readString(row.error_message);
  return {
    source: typeof row.source === 'string' ? row.source : 'unknown',
    company,
    fetched: readCount(row.fetched),
    matched: 'matched' in row ? readCount(row.matched) : null,
    droppedTitle: optionalCount(row, 'droppedTitle'),
    droppedExcluded: optionalCount(row, 'droppedExcluded'),
    droppedLocation: optionalCount(row, 'droppedLocation'),
    droppedRegion: optionalCount(row, 'droppedRegion'),
    added: 'added' in row ? readCount(row.added) : readCount(row.saved),
    alreadyHad: 'alreadyHad' in row ? readCount(row.alreadyHad) : 0,
    dismissed: optionalCount(row, 'dismissed'),
    overCap: optionalCount(row, 'overCap'),
    saveErrors: optionalCount(row, 'saveErrors'),
    errors: readCount(row.errors),
    errorMessage: errorMessage?.trim() || null,
    nearMisses: normalizeNearMisses(row.nearMisses),
  };
}

function normalizeSearchProgress(raw: unknown): SearchProgress | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const step = record.step;
  if (step !== 'fetching' && step !== 'matching' && step !== 'saving') return null;
  const index = readCount(record.index);
  const total = readCount(record.total);
  const source = readString(record.source)?.trim() ?? '';
  if (!source || index < 1 || total < 1) return null;
  const summaries = Array.isArray(record.summaries) ? record.summaries.map(normalizeSourceSummary) : [];
  return { step, source, index, total, summaries, locations: readStringList(record.locations) };
}

function normalizeSearchRun(raw: unknown): SearchRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (record.step === 'fetching' || record.step === 'matching' || record.step === 'saving') return null;
  const summaries = Array.isArray(record.summaries) ? record.summaries : [];
  return {
    summaries: summaries.map(normalizeSourceSummary),
    notes: Array.isArray(record.notes)
      ? record.notes.filter((note): note is string => typeof note === 'string')
      : [],
    locations: readStringList(record.locations),
    createdAt: readString(record.createdAt) ?? '',
  };
}

function normalizeQueueSummary(raw: unknown): QueueSummary {
  const record = (raw ?? {}) as Record<string, unknown>;
  const errors = Array.isArray(record.recentErrors) ? record.recentErrors : [];

  return {
    pending: readCount(record.pending),
    retrying: readCount(record.retrying),
    processing: readCount(record.processing),
    failed: readCount(record.failed),
    recentErrors: errors.map((item) => {
      const row = (item ?? {}) as Record<string, unknown>;
      return {
        id: readCount(row.id),
        errorMessage:
          typeof row.error_message === 'string'
            ? row.error_message
            : typeof row.errorMessage === 'string'
              ? row.errorMessage
              : '',
        createdAt:
          typeof row.created_at === 'string'
            ? row.created_at
            : typeof row.createdAt === 'string'
              ? row.createdAt
              : '',
      };
    }),
    tasks: normalizeTasks(record.tasks),
    lastSearch: normalizeSearchRun(record.lastSearch),
    searchProgress: normalizeSearchProgress(record.searchProgress),
  };
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function normalizeProfile(
  raw: unknown,
  previous?: Pick<Profile, 'skills' | 'excludeTerms'>
): Profile {
  const record = (raw ?? {}) as Record<string, unknown>;
  const boards = Array.isArray(record.boards) ? record.boards : [];
  const titleTerms = readStringList(record.titleTerms ?? record.title_terms);
  const legacyKeywords = readStringList(record.keywords);
  return {
    resume: readString(record.resume) ?? '',
    titleTerms: titleTerms.length > 0 ? titleTerms : legacyKeywords,
    skills: 'skills' in record ? readStringList(record.skills) : (previous?.skills ?? []),
    excludeTerms:
      'excludeTerms' in record || 'exclude_terms' in record
        ? readStringList(record.excludeTerms ?? record.exclude_terms)
        : (previous?.excludeTerms ?? []),
    locations: readStringList(record.locations),
    remoteFrom: readStringList(record.remoteFrom ?? record.remote_from),
    boards: boards.map((item) => {
      const row = (item ?? {}) as Record<string, unknown>;
      const source = row.source === 'lever' || row.source === 'ashby' ? row.source : 'greenhouse';
      return {
        source,
        companyName: readString(row.companyName) ?? '',
        boardToken: readString(row.boardToken) ?? '',
      };
    }),
    remoteBoards: normalizeRemoteBoards(record.remoteBoards),
    searchCadence: record.searchCadence === 'daily' || record.searchCadence === '30m' ? record.searchCadence : 'off',
    configured: record.configured === true,
    aiAvailable: record.aiAvailable === true,
    fitAccountError: record.fitAccountError === true,
    suggested: normalizeSuggested(record.suggested),
  };
}

function readFlag(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  return typeof value === 'boolean' ? value : true;
}

function normalizeRemoteBoards(raw: unknown): RemoteBoards {
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    remotive: readFlag(record, 'remotive'),
    remoteok: readFlag(record, 'remoteok'),
    himalayas: readFlag(record, 'himalayas'),
  };
}

function normalizeSuggested(raw: unknown): ProfileSuggestions | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const titleTerms = readStringList(record.titleTerms);
  const skills = readStringList(record.skills);
  if (titleTerms.length === 0 && skills.length === 0) return null;
  return { titleTerms, skills };
}

export async function fetchQueueSummary(): Promise<QueueSummary> {
  try {
    const { data } = await client.get<unknown>('/jobs/queue');
    return normalizeQueueSummary(data);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to load queue'));
  }
}

export async function updateCoverLetter(id: number, coverLetter: string): Promise<string> {
  try {
    const { data } = await client.patch<{ coverLetter?: unknown; job?: unknown }>(`/jobs/${id}`, {
      coverLetter,
    });
    if (typeof data.coverLetter === 'string') return data.coverLetter;
    const job = data.job ? normalizeJob(data.job) : null;
    return job?.coverLetter ?? coverLetter;
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to save cover letter'));
  }
}

export async function updateJobDetails(
  id: number,
  details: { description: string; notes: string }
): Promise<Job> {
  try {
    const { data } = await client.patch<{ job?: unknown }>(`/jobs/${id}`, details);
    return normalizeJob(data.job ?? { id, ...details });
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to save role details'));
  }
}

export async function deleteJob(id: number): Promise<void> {
  try {
    await client.delete(`/jobs/${id}`);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to delete role'));
  }
}

export async function updateJobStatus(id: number, status: JobStatus): Promise<Job> {
  try {
    const { data } = await client.patch<{ job?: unknown }>(`/jobs/${id}`, { status });
    return normalizeJob(data.job ?? { id, status });
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to update status'));
  }
}

export async function requestCoverLetter(id: number): Promise<void> {
  try {
    await client.post(`/jobs/${id}/cover-letter`);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to write cover letter'));
  }
}

export async function fetchProfile(): Promise<Profile> {
  try {
    const { data } = await client.get<{ profile?: unknown }>('/profile');
    return normalizeProfile(data.profile);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to load search settings'));
  }
}

export async function uploadResume(body: ArrayBuffer, contentType: 'application/pdf' | 'text/plain'): Promise<Profile> {
  try {
    const { data } = await client.post<{ profile?: unknown }>('/profile/resume', body, {
      headers: { 'Content-Type': contentType },
      transformRequest: [(payload) => payload],
    });
    return normalizeProfile(data.profile);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to read the CV file'));
  }
}

export async function saveProfile(
  profile: Omit<Profile, 'configured' | 'aiAvailable' | 'fitAccountError' | 'suggested'>
): Promise<Profile> {
  try {
    const { data } = await client.put<{ profile?: unknown }>('/profile', {
      ...profile,
      keywords: profile.titleTerms,
    });
    return normalizeProfile(data.profile, {
      skills: profile.skills,
      excludeTerms: profile.excludeTerms,
    });
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to save search settings'));
  }
}

export async function lookupCompanyBoard(query: string): Promise<BoardLookupResult> {
  try {
    const { data } = await client.post<unknown>('/profile/boards/lookup', { query });
    const record = (data ?? {}) as Record<string, unknown>;
    const boards = Array.isArray(record.boards) ? record.boards : [];
    return {
      boards: boards.flatMap((item) => {
        const row = (item ?? {}) as Record<string, unknown>;
        const source = row.source === 'lever' || row.source === 'ashby' || row.source === 'greenhouse' ? row.source : null;
        const token = readString(row.token)?.trim() ?? '';
        if (!source || !token) return [];
        return [
          {
            source,
            token,
            openRoles: readCount(row.openRoles),
            titleMatches: readCount(row.titleMatches),
          },
        ];
      }),
      message: readString(record.message),
    };
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to look up that company'));
  }
}

export async function runSearch(): Promise<void> {
  try {
    await client.post('/search/run');
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to start search'));
  }
}