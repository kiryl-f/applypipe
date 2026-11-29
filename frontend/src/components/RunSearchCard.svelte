<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchProfile, runSearch, type Profile, type SearchCadence, type SearchRun } from '../lib/api';
  import { ROUTES } from '../lib/routes';
  import LoadingBlock from './LoadingBlock.svelte';
  import InlineFeedback from './InlineFeedback.svelte';

  interface Props {
    lastSearch: SearchRun | null;
    searching: boolean;
    onsearching: () => void;
    variant?: 'compact' | 'hero';
  }

  let { lastSearch, searching, onsearching, variant = 'compact' }: Props = $props();

  let profileConfigured = $state<boolean | null>(null);
  let searchCadence = $state<SearchCadence>('off');
  let running = $state(false);
  let error = $state<string | null>(null);
  let successMessage = $state<string | null>(null);

  const busy = $derived(searching || running);
  const isHero = $derived(variant === 'hero');

  onMount(() => {
    void loadConfigured();
  });

  async function loadConfigured(): Promise<void> {
    try {
      const profile: Profile = await fetchProfile();
      profileConfigured = canSearch(profile);
      searchCadence = profile.searchCadence;
    } catch {
      profileConfigured = false;
    }
  }

  function canSearch(profile: Profile): boolean {
    const hasKeywords = profile.keywords.length > 0;
    const hasBoards = profile.boards.some((b) => b.companyName.trim() && b.boardToken.trim());
    return hasKeywords && hasBoards;
  }

  function lastSearchSummary(run: SearchRun | null): string | null {
    if (!run) return null;
    const saved = run.summaries.reduce((sum, row) => sum + row.saved, 0);
    if (saved === 0) return 'Last search found no new roles to add.';
    return `Last search added ${saved} role${saved === 1 ? '' : 's'}.`;
  }

  async function run(): Promise<void> {
    if (busy) return;
    error = null;
    successMessage = null;
    running = true;
    try {
      await runSearch();
      successMessage = 'Search queued.';
      onsearching();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to start search';
    } finally {
      running = false;
    }
  }

  function clearSuccess(): void {
    successMessage = null;
  }
</script>

<div class="search-card" class:search-card--hero={isHero}>
  {#if isHero}
    <p class="search-card__label">Run search on your saved boards</p>
    {#if profileConfigured === null}
      <LoadingBlock variant="inline" label="Checking profile…" />
    {:else if profileConfigured === false}
      <p class="search-card__hint">
        <a href={ROUTES.profile} data-router-link>Finish Profile</a> — add keywords and company boards first.
      </p>
    {:else if searching}
      <p class="search-card__hint">Searching your boards now…</p>
    {:else}
      <p class="search-card__hint">Uses keywords and boards from Profile.</p>
    {/if}
    <button
      class="btn btn--primary btn--hero"
      class:btn--busy={busy}
      type="button"
      onclick={run}
      disabled={busy || profileConfigured !== true}
    >
      {busy ? 'Starting…' : searching ? 'Searching…' : 'Run search'}
    </button>
  {:else}
    <div class="search-card__row">
      <div>
        <p class="search-card__label">Search company boards</p>
        {#if profileConfigured === null}
          <LoadingBlock variant="inline" label="Checking profile…" />
        {:else if profileConfigured === false}
          <p class="search-card__hint">
            <a href={ROUTES.profile} data-router-link>Set up Profile</a> first.
          </p>
        {:else if searching}
          <p class="search-card__hint">Searching…</p>
        {:else}
          <p class="search-card__hint">Uses your saved keywords and boards.</p>
        {/if}
      </div>
      <button
        class="btn btn--primary"
        class:btn--busy={busy}
        type="button"
        onclick={run}
        disabled={busy || profileConfigured !== true}
      >
        {busy ? 'Starting…' : 'Run search'}
      </button>
    </div>
  {/if}
  {#if searchCadence === 'daily' && !searching}
    <p class="search-card__meta">Runs once a day while ApplyPipe is open.</p>
  {/if}
  {#if lastSearchSummary(lastSearch) && !searching}
    <p class="search-card__meta">{lastSearchSummary(lastSearch)}</p>
  {/if}
  <InlineFeedback tone="success" message={successMessage} ondismiss={clearSuccess} />
  {#if error}
    <p class="form-error search-card__error" role="alert">{error}</p>
  {/if}
</div>

<style>
  .search-card {
    padding: 10px 0 12px;
    border-bottom: 1px solid var(--separator);
  }

  .search-card--hero {
    padding: 16px;
    border: 1px solid var(--separator);
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
    border-bottom: 1px solid var(--separator);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .search-card--hero .search-card__label {
    font-size: 14px;
  }

  .search-card__row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }

  .search-card__label {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
  }

  .search-card__hint {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .search-card--hero .search-card__hint {
    margin: 0;
  }

  .search-card__hint a {
    color: var(--ink);
    font-weight: 600;
    text-underline-offset: 2px;
  }

  .search-card__meta {
    margin: 0;
    font-size: 13px;
    color: var(--ink-muted);
  }

  .search-card__error {
    margin: 0;
  }
</style>