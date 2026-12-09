export const ROUTES = {
  jobs: '/jobs',
  profile: '/profile',
  add: '/add',
} as const;

export type JobsTab = 'inbox' | 'saved' | 'applied' | 'passed';

export type JobsSort = 'fit' | 'cv';

export type MatchedRoute =
  | { name: 'jobs'; jobId: number | null; tab: JobsTab | null; sort: JobsSort }
  | { name: 'profile' }
  | { name: 'add' }
  | { name: 'unknown'; path: string };

export function parseJobsTab(search: string): JobsTab | null {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'inbox' || tab === 'saved' || tab === 'applied' || tab === 'passed') return tab;
  if (tab === 'new') return 'inbox';
  return null;
}

export function parseJobsSort(search: string): JobsSort {
  return new URLSearchParams(search).get('sort') === 'cv' ? 'cv' : 'fit';
}

function jobsSearch(tab: JobsTab, sort: JobsSort): string {
  const params = new URLSearchParams();
  if (tab !== 'inbox') params.set('tab', tab);
  if (sort === 'cv') params.set('sort', 'cv');
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function jobsTabPath(tab: JobsTab, sort: JobsSort = 'fit'): string {
  return `/jobs${jobsSearch(tab, sort)}`;
}

export function matchRoute(pathname: string, search = ''): MatchedRoute {
  const path = pathname.replace(/\/+$/, '') || '/';
  const tab = parseJobsTab(search);
  const sort = parseJobsSort(search);

  if (path === ROUTES.profile) return { name: 'profile' };
  if (path === ROUTES.add) return { name: 'add' };

  if (path === ROUTES.jobs || path === '/') return { name: 'jobs', jobId: null, tab, sort };

  const jobMatch = /^\/jobs\/(\d+)$/.exec(path);
  if (jobMatch) {
    const jobId = Number(jobMatch[1]);
    if (Number.isInteger(jobId) && jobId > 0) {
      return { name: 'jobs', jobId, tab, sort };
    }
  }

  return { name: 'unknown', path };
}

export function jobDetailPath(id: number, tab: JobsTab = 'inbox', sort: JobsSort = 'fit'): string {
  return `/jobs/${id}${jobsSearch(tab, sort)}`;
}