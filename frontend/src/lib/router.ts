import { matchRoute, type MatchedRoute } from './routes';

type Listener = (route: MatchedRoute) => void;

const listeners = new Set<Listener>();

function currentLocation(): string {
  return window.location.pathname + window.location.search;
}

export function getRoute(): MatchedRoute {
  return matchRoute(window.location.pathname, window.location.search);
}

export function navigate(path: string, options?: { replace?: boolean }): void {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (normalized === currentLocation()) {
    notify();
    return;
  }
  if (options?.replace) {
    window.history.replaceState(null, '', normalized);
  } else {
    window.history.pushState(null, '', normalized);
  }
  notify();
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  const route = getRoute();
  for (const listener of listeners) listener(route);
}

export function initRouter(): () => void {
  const onPopState = (): void => notify();
  window.addEventListener('popstate', onPopState);

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[data-router-link]');
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.getAttribute('href');
    if (!href || !href.startsWith('/') || anchor.target === '_blank') return;
    event.preventDefault();
    navigate(href);
  });

  return () => window.removeEventListener('popstate', onPopState);
}
