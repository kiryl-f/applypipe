import { AxiosInstance } from 'axios';

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DETAIL_URL = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';

export type LinkedinFetched =
  | { ok: true; html: string }
  | { ok: false; throttled: boolean; status?: number; reason: string };

export interface LinkedinFetchOptions {
  client: AxiosInstance;
  /** Pause before every request after the first. */
  delayMs: number;
  retryDelayMs: number;
  maxAttempts: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export function linkedinDetailUrl(externalId: string): string {
  return `${DETAIL_URL}/${externalId}`;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason ?? new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms + Math.floor(Math.random() * Math.min(ms, 2000)));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * LinkedIn answers a share of logged-out requests with 429 or 999 at random; a pause and retry gets through.
 * Other statuses are not retried.
 */
export function createLinkedinFetch(options: LinkedinFetchOptions) {
  const { client, delayMs, retryDelayMs, maxAttempts, timeoutMs, signal } = options;
  let requests = 0;

  return async function fetchHtml(url: string, params?: Record<string, string>): Promise<LinkedinFetched> {
    let reason = 'no response';
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await wait(attempt === 1 ? (requests > 0 ? delayMs : 0) : retryDelayMs * (attempt - 1), signal);
      requests += 1;
      try {
        const res = await client.get<string>(url, {
          params,
          signal,
          timeout: timeoutMs,
          responseType: 'text',
          validateStatus: () => true,
          headers: {
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': USER_AGENT,
          },
        });
        if (res.status >= 200 && res.status < 300) return { ok: true, html: String(res.data ?? '') };
        reason = `status ${res.status}`;
        if (res.status !== 429 && res.status !== 999) return { ok: false, throttled: false, status: res.status, reason };
      } catch (err) {
        if (signal?.aborted) throw err;
        reason = err instanceof Error ? err.message : String(err);
      }
    }
    return { ok: false, throttled: true, reason };
  };
}
