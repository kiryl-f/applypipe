<script lang="ts">
  import type { Job, QueueSummary } from '../lib/api';
  import RunSearchCard from './RunSearchCard.svelte';
  import SearchRunDetails from './SearchRunDetails.svelte';
  import QueueStrip from './QueueStrip.svelte';

  interface Props {
    lastSearch: QueueSummary['lastSearch'];
    searching: boolean;
    onsearching: () => void;
    summary: QueueSummary | null;
    notice: string | null;
    error: string | null;
    jobs: Job[];
  }

  let { lastSearch, searching, onsearching, summary, notice, error, jobs }: Props = $props();
</script>

<header class="jobs-header">
  <div class="jobs-header__intro">
    <h1 class="jobs-header__title">Your roles</h1>
    <p class="jobs-header__lead">Search company boards, then work the list.</p>
  </div>
  <RunSearchCard variant="hero" {lastSearch} {searching} {onsearching} />
  <SearchRunDetails run={lastSearch} {searching} />
  <QueueStrip variant="banner" {summary} {notice} {error} {jobs} />
</header>

<style>
  .jobs-header {
    grid-column: 1 / -1;
    padding: var(--page-gutter) var(--page-gutter) 16px;
    border-bottom: 1px solid var(--separator);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .jobs-header__title {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
  }

  .jobs-header__lead {
    margin: 6px 0 0;
    font-size: 15px;
    line-height: 1.45;
    color: var(--ink-muted);
  }

  @media (max-width: 800px) {
    .jobs-header {
      padding: 16px 16px 12px;
    }

    :global(.workspace.show-reader) .jobs-header {
      display: none;
    }
  }
</style>