export const ROUTES = {
  jobs: '/jobs',
  profile: '/profile',
  add: '/add',
} as const;

export type MatchedRoute =
  | { name: 'jobs'; jobId: number | null }
  | { name: 'profile' }
  | { name: 'add' }
  | { name: 'unknown'; path: string };

export function matchRoute(pathname: string): MatchedRoute {
  const path = pathname.replace(/\/+$/, '') || '/';

  if (path === ROUTES.profile) return { name: 'profile' };
  if (path === ROUTES.add) return { name: 'add' };

  if (path === ROUTES.jobs || path === '/') return { name: 'jobs', jobId: null };

  const jobMatch = /^\/jobs\/(\d+)$/.exec(path);
  if (jobMatch) {
    const jobId = Number(jobMatch[1]);
    if (Number.isInteger(jobId) && jobId > 0) {
      return { name: 'jobs', jobId };
    }
  }

  return { name: 'unknown', path };
}

export function jobDetailPath(id: number): string {
  return `/jobs/${id}`;
}