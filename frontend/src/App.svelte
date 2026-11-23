<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchCurrentUser, logout, setUnauthorizedHandler, type User } from './lib/api';
  import LoginForm from './components/LoginForm.svelte';
  import JobWorkspace from './components/JobWorkspace.svelte';

  let user = $state<User | null>(null);
  let checking = $state(true);
  let signingOut = $state(false);
  let signOutError = $state<string | null>(null);

  onMount(() => {
    setUnauthorizedHandler(() => {
      user = null;
    });
    void checkSession();
  });

  async function checkSession(): Promise<void> {
    checking = true;
    try {
      user = await fetchCurrentUser();
    } catch {
      user = null;
    } finally {
      checking = false;
    }
  }

  function handleSignedIn(signedInUser: User): void {
    user = signedInUser;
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
  <LoginForm signedin={handleSignedIn} />
{:else}
  <div class="shell">
    <header class="topbar">
      <span class="topbar__name">ApplyPipe</span>
      <div class="topbar__account">
        <span class="topbar__user">{user.username}</span>
        <button
          class="btn btn--ghost"
          type="button"
          onclick={handleSignOut}
          disabled={signingOut}
        >
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
      {#if signOutError}
        <p class="topbar__error" role="alert">{signOutError}</p>
      {/if}
    </header>
    <JobWorkspace />
  </div>
{/if}

<style>
  .shell {
    height: 100vh;
    display: grid;
    grid-template-rows: auto 1fr;
    overflow: hidden;
  }

  .topbar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 20px;
    height: 57px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }

  .topbar__name {
    font-weight: 600;
    font-size: 15px;
    letter-spacing: -0.01em;
  }

  .topbar__account {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .topbar__user {
    font-family: var(--font-mono);
    font-size: 13px;
    color: var(--ink-muted);
  }

  .topbar__error {
    position: absolute;
    top: calc(100% + 6px);
    right: 20px;
    margin: 0;
    padding: 6px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    border-radius: 6px;
    font-size: 13px;
  }
</style>