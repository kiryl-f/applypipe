import axios, { type AxiosError } from 'axios';

export interface User {
  id: number;
  username: string;
  expiresAt?: string;
}

export interface Job {
  id: number;
  title: string;
  company: string | null;
  url: string;
  description: string | null;
  coverLetter: string | null;
  createdAt: string;
}

export interface JobEnqueueInput {
  title: string;
  url: string;
  company?: string;
  description?: string;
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

function normalizeJob(raw: unknown): Job {
  const record = (raw ?? {}) as Record<string, unknown>;
  const readString = (value: unknown): string | null =>
    typeof value === 'string' ? value : null;

  return {
    id: Number(record.id),
    title: readString(record.title) ?? '',
    company: readString(record.company),
    url: readString(record.url) ?? '',
    description: readString(record.description),
    coverLetter: readString(record.cover_letter) ?? readString(record.coverLetter),
    createdAt: readString(record.created_at) ?? readString(record.createdAt) ?? '',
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

export async function fetchJobs(): Promise<Job[]> {
  try {
    const { data } = await client.get<{ jobs?: unknown[] } | unknown[]>('/jobs');
    const list = Array.isArray(data) ? data : (data.jobs ?? []);
    return list.map(normalizeJob);
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to load jobs'));
  }
}

export async function enqueueJob(input: JobEnqueueInput): Promise<number> {
  try {
    const { data } = await client.post<{ queueId?: unknown }>('/jobs/enqueue', {
      title: input.title.trim(),
      url: input.url.trim(),
      company: input.company?.trim() || undefined,
      description: input.description?.trim() || undefined,
    });
    const queueId = Number(data.queueId);
    if (!Number.isInteger(queueId)) {
      throw new Error('Queue did not return an id');
    }
    return queueId;
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to queue job'));
  }
}

function readCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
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
  };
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
    const { data } = await client.patch<{ coverLetter?: unknown }>(`/jobs/${id}`, {
      coverLetter,
    });
    return typeof data.coverLetter === 'string' ? data.coverLetter : coverLetter;
  } catch (error) {
    throw new Error(extractErrorMessage(error, 'Failed to save cover letter'));
  }
}