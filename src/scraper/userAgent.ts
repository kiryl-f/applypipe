/** Sent on every job-board request. No contact details. */
export const JOB_SOURCE_USER_AGENT = 'ApplyPipe/1.0 (personal job tracker)';

export function jobSourceHeaders(): { Accept: string; 'User-Agent': string } {
  return {
    Accept: 'application/json',
    'User-Agent': JOB_SOURCE_USER_AGENT,
  };
}
