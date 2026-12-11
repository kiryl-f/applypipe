<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchProfile,
    runSearch,
    type SearchCadence,
    type SearchProgress,
    type SearchRun,
    type StatusCounts,
  } from '../lib/api';
  import { overlay } from '../lib/overlay';
  import { ROUTES, type JobsTab } from '../lib/routes';
  import { describeSearch, publicError } from '../lib/searchPresentation';
  import ProfileMenu from './ProfileMenu.svelte';
  import SearchRunDetails from './SearchRunDetails.svelte';

  interface Props {
    tab: JobsTab;
    counts: StatusCounts;
    username: string;
    signingOut: boolean;
    signOutError: string | null;
    queueHint: string | null;
    lastSearch: SearchRun | null;
    searchProgress: SearchProgress | null;
    searching: boolean;
    queued: boolean;
    queueError: string | null;
    detailsRequest: number;
    onsearching: () => void;
    ontab: (tab: JobsTab) => void;
    onadd: () => void;
    onsignout: () => void;
  }

  let {
    tab,
    counts,
    username,
    signingOut,
    signOutError,
    queueHint,
    lastSearch,
    searchProgress,
    searching,
    queued,
    queueError,
    detailsRequest,
    onsearching,
    ontab,
    onadd,
    onsignout,
  }: Props = $props();

  const tabs: { id: JobsTab; label: string; count: keyof StatusCounts }[] = [
    { id: 'inbox', label: 'Inbox', count: 'new' },
    { id: 'saved', label: 'Saved', count: 'saved' },
    { id: 'applied', label: 'Applied', count: 'applied' },
    { id: 'passed', label: 'Passed', count: 'passed' },
  ];

  let ready = $state<boolean | null>(null);
  let searchCadence = $state<SearchCadence>('off');
  let starting = $state(false);
  let runError = $state<string | null>(null);
  let detailsOpen = $state(false);
  let statusButton = $state<HTMLButtonElement | null>(null);
  let phoneStatusButton = $state<HTMLButtonElement | null>(null);

  const busy = $derived(searching || queued || starting);
  const shownError = $derived(publicError(runError ?? queueError));
  const status = $derived(
    describeSearch({
      run: lastSearch,
      searching,
      queued: queued || starting,
      ready,
      progress: searchProgress,
    })
  );
  const scheduleNote = $derived(
    searching || queued || starting
      ? null
      : searchCadence === '30m'
        ? 'Searches run every 30 minutes.'
        : searchCadence === 'daily'
          ? 'Searches run once a day.'
          : null
  );
  const phoneStatus = $derived.by(() => {
    const main = shownError ? shownError : status.linkLabel ? `${status.message} ${status.linkLabel}` : status.message;
    if (queueHint && queueHint !== main) return `${main} · ${queueHint}`;
    return main;
  });
  const popoverIgnore = $derived(
    [statusButton, phoneStatusButton].filter((node): node is HTMLButtonElement => node !== null)
  );

  onMount(() => {
    void loadConfigured();
  });

  async function loadConfigured(): Promise<void> {
    try {
      const profile = await fetchProfile();
      const boards = profile.boards.filter((board) => board.companyName.trim() && board.boardToken.trim());
      const remote =
        profile.remoteBoards.remotive || profile.remoteBoards.remoteok || profile.remoteBoards.himalayas;
      ready = profile.titleTerms.length > 0 && (boards.length > 0 || remote);
      searchCadence = profile.searchCadence;
    } catch {
      ready = false;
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

  $effect(() => {
    if (detailsRequest > 0) detailsOpen = true;
  });

  function closeDetails(): void {
    detailsOpen = false;
  }
</script>

<header class="top">
  <a class="brand" href={ROUTES.jobs} data-router-link>ApplyPipe</a>
  <nav class="tabs" aria-label="Role status">
    {#each tabs as item (item.id)}
      <button
        class="tab"
        type="button"
        aria-current={tab === item.id ? 'page' : undefined}
        onclick={() => ontab(item.id)}
      >
        {item.label}
        <span class="tab__n">{counts[item.count]}</span>
      </button>
    {/each}
  </nav>
  <div class="top__right">
    {#if queueHint}
      <p class="queue-hint" role="status">{queueHint}</p>
    {/if}
    <div class="search-cluster">
      <button
        bind:this={statusButton}
        class="search-status"
        class:search-status--error={Boolean(shownError)}
        type="button"
        aria-expanded={detailsOpen}
        onclick={() => (detailsOpen = !detailsOpen)}
      >
        {shownError ?? status.message}
      </button>
      {#if status.linkLabel && status.link}
        <a class="search-status__link" href={ROUTES.profile} data-router-link>{status.linkLabel}</a>
      {/if}
    </div>
    <button
      class="btn"
      class:btn--busy={busy}
      type="button"
      aria-label="Run search"
      onclick={run}
      disabled={busy || ready !== true}
    >
      <span aria-hidden="true">↻</span>
      <span class="btn__label">Run search</span>
    </button>
    <button class="btn" type="button" aria-label="Add role" onclick={onadd}>
      <span aria-hidden="true">+</span>
      <span class="btn__label">Add role</span>
    </button>
    <ProfileMenu {username} {signingOut} {signOutError} {onsignout} />
  </div>
  <button
    bind:this={phoneStatusButton}
    class="status-line"
    class:status-line--error={Boolean(shownError)}
    type="button"
    aria-expanded={detailsOpen}
    onclick={() => (detailsOpen = !detailsOpen)}
  >
    {phoneStatus}
  </button>
  {#if detailsOpen}
    <div
      class="pop"
      role="dialog"
      aria-label="Search details"
      use:overlay={{ onclose: closeDetails, ignore: popoverIgnore }}
    >
      <SearchRunDetails run={lastSearch} {searching} progress={searchProgress} />
      {#if scheduleNote}
        <p class="pop__daily">{scheduleNote}</p>
      {/if}
      {#if !searching && !lastSearch && !scheduleNote}
        <p class="pop__daily">No search yet.</p>
      {/if}
    </div>
  {/if}
</header>

<style>
  .top {
    position: relative;
    display: flex;
    align-items: center;
    gap: 20px;
    padding: 0 16px;
    height: 48px;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
    min-width: 0;
  }

  .brand {
    font-weight: var(--head-weight);
    font-size: 17px;
    letter-spacing: -0.01em;
    color: var(--ink);
    text-decoration: none;
    white-space: nowrap;
  }

  .tabs {
    display: flex;
    gap: 2px;
    align-self: stretch;
    flex-shrink: 0;
  }

  .tab {
    border: 0;
    background: none;
    padding: 0 12px;
    color: var(--ink-2);
    font-weight: 500;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    display: flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
  }

  .tab:hover {
    color: var(--ink);
  }

  .tab[aria-current='page'] {
    color: var(--ink);
    border-bottom-color: var(--accent);
    font-weight: 600;
  }

  .tab__n {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    padding: 1px 6px;
    border-radius: 99px;
    background: var(--panel-2);
    color: var(--ink-2);
  }

  .tab[aria-current='page'] .tab__n {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .top__right {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1 1 auto;
    min-width: 0;
    justify-content: flex-end;
  }

  .queue-hint {
    margin: 0;
    color: var(--ink-2);
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 220px;
  }

  .search-cluster {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 auto;
    min-width: 0;
    max-width: 360px;
  }

  .search-status {
    border: 0;
    background: none;
    padding: 0;
    color: var(--ink-3);
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1 1 auto;
    min-width: 0;
    max-width: 100%;
    text-align: left;
  }

  .search-status--error {
    color: var(--danger);
    font-weight: 600;
  }

  .search-status__link {
    color: var(--accent);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }

  .status-line {
    display: none;
  }

  .pop {
    position: absolute;
    top: calc(100% + 4px);
    right: 16px;
    z-index: 30;
    width: min(440px, calc(100vw - 32px));
    max-height: min(420px, calc(100dvh - 80px));
    overflow: auto;
    overflow-wrap: anywhere;
    padding: 12px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }

  .pop__daily {
    margin: 8px 0 0;
    color: var(--ink-3);
    font-size: 13px;
  }

  @media (max-width: 800px) {
    .top {
      flex-wrap: wrap;
      height: auto;
      gap: 0 8px;
      padding: 8px 12px 0;
    }

    .tabs {
      order: 3;
      flex: 1 0 100%;
      height: 40px;
      overflow-x: auto;
      margin-top: 4px;
    }

    .tab {
      padding: 0 10px;
    }

    .top__right {
      gap: 6px;
    }

    .queue-hint,
    .btn__label,
    .search-status,
    .search-status__link {
      display: none;
    }

    .status-line {
      display: block;
      order: 4;
      flex: 1 0 100%;
      width: 100%;
      margin: 0;
      padding: 2px 0 8px;
      border: 0;
      background: none;
      text-align: left;
      color: var(--ink-3);
      font-size: 12px;
      line-height: 1.35;
      white-space: normal;
    }

    .status-line--error {
      color: var(--danger);
      font-weight: 600;
    }

    .pop {
      left: 12px;
      right: 12px;
      width: auto;
    }
  }
</style>
