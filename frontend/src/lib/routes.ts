export const ROUTES = {
  jobs: '/jobs',
  profile: '/profile',
  add: '/add',
} as const;

export type JobsTab = 'inbox' | 'saved' | 'applied' | 'passed';

export type MatchedRoute =
  | { name: 'jobs'; jobId: number | null; tab: JobsTab | null }
  | { name: 'profile' }
  | { name: 'add' }
  | { name: 'unknown'; path: string };

export function parseJobsTab(search: string): JobsTab | null {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'inbox' || tab === 'saved' || tab === 'applied' || tab === 'passed') return tab;
  if (tab === 'new') return 'inbox';
  return null;
}

export function jobsTabPath(tab: JobsTab): string {
  return tab === 'inbox' ? '/jobs' : `/jobs?tab=${tab}`;
}

export function matchRoute(pathname: string, search = ''): MatchedRoute {
  const path = pathname.replace(/\/+$/, '') || '/';
  const tab = parseJobsTab(search);

  if (path === ROUTES.profile) return { name: 'profile' };
  if (path === ROUTES.add) return { name: 'add' };

  if (path === ROUTES.jobs || path === '/') return { name: 'jobs', jobId: null, tab };

  const jobMatch = /^\/jobs\/(\d+)$/.exec(path);
  if (jobMatch) {
    const jobId = Number(jobMatch[1]);
    if (Number.isInteger(jobId) && jobId > 0) {
      return { name: 'jobs', jobId, tab };
    }
  }

  return { name: 'unknown', path };
}

export function jobDetailPath(id: number): string {
  return `/jobs/${id}`;
}