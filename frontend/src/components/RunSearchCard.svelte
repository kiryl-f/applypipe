<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { fetchProfile, runSearch, type SearchCadence, type SearchRun } from '../lib/api';
  import { ROUTES } from '../lib/routes';
  import { describeSearch, publicError } from '../lib/searchPresentation';

  interface Props {
    lastSearch: SearchRun | null;
    searching: boolean;
    queued: boolean;
    notice: string | null;
    error: string | null;
    onsearching: () => void;
    details?: Snippet;
  }

  let { lastSearch, searching, queued, notice, error, onsearching, details }: Props = $props();

  let ready = $state<boolean | null>(null);
  let searchCadence = $state<SearchCadence>('off');
  let companyCount = $state(0);
  let starting = $state(false);
  let runError = $state<string | null>(null);

  const busy = $derived(searching || queued || starting);
  const shownError = $derived(publicError(runError ?? error));
  const status = $derived(
    describeSearch({
      run: lastSearch,
      searching,
      queued: queued || starting,
      ready,
      companyCount,
    })
  );

  onMount(() => {
    void loadConfigured();
  });

  async function loadConfigured(): Promise<void> {
    try {
      const profile = await fetchProfile();
      const boards = profile.boards.filter((board) => board.companyName.trim() && board.boardToken.trim());
      ready = profile.titleTerms.length > 0 && boards.length > 0;
      companyCount = boards.length;
      searchCadence = profile.searchCadence;
    } catch {
      ready = false;
      companyCount = 0;
    }
  }

  async function run(): Promise<void> {
    if (busy) return;
    runError = null;
    starting = true;
    try {
      await runSearch();
      onsearching();
    } catch (err) {
      starting = false;
      runError = err instanceof Error ? err.message : 'Failed to start search';
    }
  }

  $effect(() => {
    if (searching || queued) starting = false;
  });
</script>

<div class="search-run">
  <button
    class="btn btn--primary search-run__button"
    class:btn--busy={busy}
    type="button"
    onclick={run}
    disabled={busy || ready !== true}
  >
    Run search
  </button>
  <div class="search-run__status">
    <p class="search-run__line">
      {#if status.message}<span>{status.message}</span>{/if}
      {#if status.linkLabel}
        {' '}
        <a href={ROUTES.profile} data-router-link>{status.linkLabel}</a>
      {/if}
    </p>
    {#if details}
      {@render details()}
    {/if}
    {#if searchCadence === 'daily' && !searching && !queued && !starting}
      <p class="search-run__daily">Runs once a day while the worker process is running.</p>
    {/if}
    {#if notice}
      <p class="search-run__note">{notice}</p>
    {/if}
    {#if shownError}
      <p class="form-error search-run__error" role="alert">{shownError}</p>
    {/if}
  </div>
</div>

<style>
  .search-run {
    display: contents;
  }

  .search-run__button {
    grid-column: 2;
    grid-row: 1;
    justify-self: end;
    align-self: center;
  }

  .search-run__status {
    grid-column: 1 / -1;
    grid-row: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
    min-width: 0;
  }

  .search-run__line {
    margin: 0;
    font-size: 13px;
    line-height: 1.35;
    color: var(--ink-muted);
    min-height: 1.35em;
  }

  .search-run__line a {
    color: var(--ink);
    font-weight: 600;
    text-underline-offset: 2px;
  }

  .search-run__daily,
  .search-run__note,
  .search-run__error {
    flex: 1 0 100%;
    margin: 0;
    font-size: 13px;
    line-height: 1.35;
  }

  .search-run__daily,
  .search-run__note {
    color: var(--ink-faint);
  }
</style>
