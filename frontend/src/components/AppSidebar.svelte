<script lang="ts">
  import { ROUTES } from '../lib/routes';
  import type { MatchedRoute } from '../lib/routes';

  interface Props {
    route: MatchedRoute;
    username: string;
    signingOut: boolean;
    queueHint?: string | null;
    onsignout: () => void;
  }

  let { route, username, signingOut, queueHint = null, onsignout }: Props = $props();

  const jobsActive = $derived(route.name === 'jobs');
  const profileActive = $derived(route.name === 'profile');
  const addActive = $derived(route.name === 'add');
</script>

<aside class="sidebar" aria-label="App navigation">
  <div class="sidebar__top">
    <a class="sidebar__brand" href={ROUTES.jobs} data-router-link>ApplyPipe</a>

    {#if queueHint}
      <p class="sidebar__queue" role="status">{queueHint}</p>
    {/if}

    <nav class="sidebar__nav" aria-label="Main">
      <a
        class="sidebar__link"
        href={ROUTES.jobs}
        data-router-link
        aria-current={jobsActive ? 'page' : undefined}
      >
        Jobs
      </a>
      <a
        class="sidebar__link"
        href={ROUTES.profile}
        data-router-link
        aria-current={profileActive ? 'page' : undefined}
      >
        Profile
      </a>
      <a
        class="sidebar__link"
        href={ROUTES.add}
        data-router-link
        aria-current={addActive ? 'page' : undefined}
      >
        Add role
      </a>
    </nav>
  </div>

  <footer class="sidebar__foot">
    <span class="sidebar__user">{username}</span>
    <button class="btn btn--text sidebar__signout" type="button" onclick={onsignout} disabled={signingOut}>
      {signingOut ? 'Signing out…' : 'Sign out'}
    </button>
  </footer>
</aside>

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-height: 0;
    padding: 20px 14px calc(14px + env(safe-area-inset-bottom, 0px));
    background: var(--paper);
    border-right: 1px solid var(--separator);
  }

  .sidebar__brand {
    display: block;
    margin-bottom: 20px;
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.02em;
    color: var(--ink);
    text-decoration: none;
  }

  .sidebar__queue {
    margin: -8px 0 14px;
    padding: 8px 10px;
    font-size: 12px;
    line-height: 1.35;
    color: var(--ink);
    background: var(--accent-soft);
    border-radius: var(--radius);
  }

  .sidebar__nav {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sidebar__link {
    display: block;
    padding: 10px 12px;
    font-size: 15px;
    font-weight: 500;
    color: var(--ink-muted);
    text-decoration: none;
    border-radius: var(--radius-lg);
    transition: background-color 120ms ease, color 120ms ease;
  }

  @media (hover: hover) and (pointer: fine) {
    .sidebar__link:hover {
      color: var(--ink);
      background: var(--surface-sunken);
    }
  }

  .sidebar__link[aria-current='page'] {
    color: var(--accent);
    font-weight: 600;
    background: var(--accent-soft);
  }

  .sidebar__link:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: 2px;
  }

  .sidebar__foot {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: 16px;
    border-top: 1px solid var(--separator);
  }

  .sidebar__user {
    font-size: 13px;
    color: var(--ink-faint);
    padding: 0 4px;
  }

  .sidebar__signout {
    align-self: flex-start;
    margin-left: -4px;
  }

  @media (max-width: 800px) {
    .sidebar {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 20;
      flex-direction: row;
      align-items: stretch;
      gap: 0;
      padding: 0 calc(8px + env(safe-area-inset-right, 0px)) env(safe-area-inset-bottom, 0px)
        calc(8px + env(safe-area-inset-left, 0px));
      height: auto;
      min-height: 52px;
      border-right: none;
      border-top: 1px solid var(--separator);
      background: var(--chrome-bg);
      backdrop-filter: blur(20px) saturate(180%);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
    }

    .sidebar__top {
      display: contents;
    }

    .sidebar__brand,
    .sidebar__queue,
    .sidebar__foot {
      display: none;
    }

    .sidebar__nav {
      flex: 1;
      flex-direction: row;
      align-items: stretch;
      gap: 4px;
      padding: 6px 0;
    }

    .sidebar__link {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 8px 6px;
      font-size: 13px;
      text-align: center;
      border-radius: var(--radius);
    }
  }

  @media (prefers-reduced-transparency: reduce) {
    @media (max-width: 800px) {
      .sidebar {
        background: var(--surface);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
    }
  }
</style>