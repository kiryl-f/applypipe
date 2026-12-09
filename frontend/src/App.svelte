<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchCurrentUser, fetchNeedsSetup, logout, setUnauthorizedHandler, type User } from './lib/api';
  import { getRoute, initRouter, navigate, subscribe } from './lib/router';
  import { ROUTES, type MatchedRoute } from './lib/routes';
  import ProfileMenu from './components/ProfileMenu.svelte';
  import ProfilePage from './components/ProfilePage.svelte';
  import LoginForm from './components/LoginForm.svelte';
  import JobsView from './views/JobsView.svelte';

  let user = $state<User | null>(null);
  let needsSetup = $state(false);
  let checking = $state(true);
  let signingOut = $state(false);
  let signOutError = $state<string | null>(null);
  let route = $state<MatchedRoute>(getRoute());

  const selectedJobId = $derived(route.name === 'jobs' ? route.jobId : null);
  const urlTab = $derived(route.name === 'jobs' ? route.tab : null);
  const urlSort = $derived(route.name === 'jobs' ? route.sort : 'fit');

  onMount(() => {
    setUnauthorizedHandler(() => {
      user = null;
    });
    const teardownRouter = initRouter();
    const unsubRoute = subscribe((next) => {
      route = next;
    });
    void checkSession();
    return () => {
      teardownRouter();
      unsubRoute();
    };
  });

  async function checkSession(): Promise<void> {
    checking = true;
    try {
      user = await fetchCurrentUser();
      if (user) {
        needsSetup = false;
        normalizeRoute();
      } else {
        try {
          needsSetup = await fetchNeedsSetup();
        } catch {
          needsSetup = false;
        }
      }
    } catch {
      user = null;
    } finally {
      checking = false;
    }
  }

  function normalizeRoute(): void {
    const current = getRoute();
    if (current.name === 'unknown') {
      navigate(ROUTES.jobs, { replace: true });
      route = getRoute();
      return;
    }
    if (window.location.pathname === '/') {
      navigate(ROUTES.jobs, { replace: true });
      route = getRoute();
    }
  }

  function handleSignedIn(signedInUser: User): void {
    user = signedInUser;
    needsSetup = false;
    normalizeRoute();
  }

  async function handleSignOut(): Promise<void> {
    if (signingOut) return;
    signingOut = true;
    signOutError = null;
    try {
      await logout();
      user = null;
    } catch (error) {
      signOutError = error instanceof Error ? error.message : 'Failed to sign out';
    } finally {
      signingOut = false;
    }
  }
</script>

{#if checking}
  <div class="boot">
    <span class="boot__spinner" aria-hidden="true"></span>
    <span>Checking session…</span>
  </div>
{:else if !user}
  <LoginForm {needsSetup} signedin={handleSignedIn} />
{:else if route.name === 'jobs' || route.name === 'add'}
  <JobsView
    {selectedJobId}
    {urlTab}
    {urlSort}
    addOpen={route.name === 'add'}
    username={user.username}
    {signingOut}
    {signOutError}
    onsignout={handleSignOut}
  />
{:else if route.name === 'profile'}
  <div class="page">
    <header class="top">
      <a class="brand" href={ROUTES.jobs} data-router-link>ApplyPipe</a>
      <ProfileMenu username={user.username} {signingOut} {signOutError} onsignout={handleSignOut} />
    </header>
    <ProfilePage />
  </div>
{:else}
  <div class="missing">
    <p>Page not found.</p>
    <a href={ROUTES.jobs} data-router-link class="btn btn--primary">Go to Jobs</a>
  </div>
{/if}

<style>
  .page {
    height: 100vh;
    height: 100dvh;
    min-width: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    background: var(--bg);
  }

  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    height: 48px;
    padding: 0 16px;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
  }

  .brand {
    color: var(--ink);
    font-weight: var(--head-weight);
    font-size: 17px;
    letter-spacing: -0.01em;
    text-decoration: none;
  }

  .missing {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    color: var(--ink-2);
  }
</style>
