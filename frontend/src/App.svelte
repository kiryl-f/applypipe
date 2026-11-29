<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchCurrentUser, fetchNeedsSetup, logout, setUnauthorizedHandler, type User } from './lib/api';
  import { getRoute, initRouter, navigate, subscribe } from './lib/router';
  import { ROUTES, type MatchedRoute } from './lib/routes';
  import { subscribeShellQueueHint } from './lib/shellQueue';
  import AppSidebar from './components/AppSidebar.svelte';
  import ProfilePage from './components/ProfilePage.svelte';
  import LoginForm from './components/LoginForm.svelte';
  import JobsView from './views/JobsView.svelte';
  import AddJobView from './views/AddJobView.svelte';

  let user = $state<User | null>(null);
  let needsSetup = $state(false);
  let checking = $state(true);
  let signingOut = $state(false);
  let signOutError = $state<string | null>(null);
  let route = $state<MatchedRoute>(getRoute());
  let queueHint = $state<string | null>(null);

  const selectedJobId = $derived(route.name === 'jobs' ? route.jobId : null);

  onMount(() => {
    setUnauthorizedHandler(() => {
      user = null;
    });
    const teardownRouter = initRouter();
    const unsubRoute = subscribe((next) => {
      route = next;
    });
    const unsubQueue = subscribeShellQueueHint((value) => {
      queueHint = value;
    });
    void checkSession();
    return () => {
      teardownRouter();
      unsubRoute();
      unsubQueue();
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
{:else}
  <div class="shell">
    <div class="shell__canvas-wrap">
      <main
        class="canvas"
        class:canvas--scroll={route.name === 'profile' || route.name === 'add'}
      >
        {#if route.name === 'jobs'}
          <JobsView {selectedJobId} />
        {:else if route.name === 'profile'}
          <ProfilePage />
        {:else if route.name === 'add'}
          <AddJobView />
        {:else}
          <div class="canvas__fallback">
            <p>Page not found.</p>
            <a href={ROUTES.jobs} data-router-link class="btn btn--primary">Go to Jobs</a>
          </div>
        {/if}
      </main>
      {#if signOutError}
        <p class="form-error shell__error" role="alert">{signOutError}</p>
      {/if}
    </div>
    <AppSidebar
      {route}
      username={user.username}
      {signingOut}
      {queueHint}
      onsignout={handleSignOut}
    />
  </div>
{/if}

<style>
  .shell {
    height: 100vh;
    height: 100dvh;
    display: grid;
    grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
    grid-template-areas: 'sidebar canvas';
    background: var(--paper);
    overflow: hidden;
  }

  .shell :global(.sidebar) {
    grid-area: sidebar;
  }

  .shell__canvas-wrap {
    grid-area: canvas;
    position: relative;
    min-width: 0;
    min-height: 0;
    padding: var(--canvas-inset) var(--canvas-inset) var(--canvas-inset) 0;
    display: flex;
    flex-direction: column;
  }

  .canvas {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: var(--surface);
    border: 1px solid var(--separator);
    border-radius: var(--radius-canvas);
    box-shadow: var(--shadow-sm);
  }

  .canvas--scroll :global(.page-scroll) {
    height: 100%;
  }

  .canvas__fallback {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    height: 100%;
    color: var(--ink-muted);
  }

  .shell__error {
    position: absolute;
    bottom: calc(var(--canvas-inset) + 8px);
    right: var(--canvas-inset);
    margin: 0;
    z-index: 2;
    padding: 6px 10px;
    background: var(--danger-soft);
    border-radius: var(--radius);
  }

  @media (max-width: 800px) {
    .shell {
      grid-template-columns: 1fr;
      grid-template-areas: 'canvas';
    }

    .shell :global(.sidebar) {
      grid-area: unset;
    }

    .shell__canvas-wrap {
      padding: 0;
    }

    .canvas {
      border: none;
      border-radius: 0;
      box-shadow: none;
    }

    .canvas--scroll,
    .canvas {
      padding-bottom: 56px;
    }
  }
</style>