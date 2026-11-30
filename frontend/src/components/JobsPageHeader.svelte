<script lang="ts">
  import type { SearchRun } from '../lib/api';
  import RunSearchCard from './RunSearchCard.svelte';
  import SearchRunDetails from './SearchRunDetails.svelte';

  interface Props {
    lastSearch: SearchRun | null;
    searching: boolean;
    queued: boolean;
    onsearching: () => void;
    notice: string | null;
    error: string | null;
  }

  let { lastSearch, searching, queued, onsearching, notice, error }: Props = $props();
</script>

<header class="jobs-header">
  <h1 class="jobs-header__title">Your roles</h1>
  <RunSearchCard {lastSearch} {searching} {queued} {notice} {error} {onsearching}>
    {#snippet details()}
      <SearchRunDetails run={lastSearch} {searching} />
    {/snippet}
  </RunSearchCard>
</header>

<style>
  .jobs-header {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 12px;
    row-gap: 2px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--separator);
    background: var(--surface);
  }

  .jobs-header__title {
    grid-column: 1;
    grid-row: 1;
    margin: 0;
    min-width: 0;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }

  @media (max-width: 800px) {
    .jobs-header {
      padding: 8px 16px 10px;
    }

    :global(.workspace.show-reader) .jobs-header {
      display: none;
    }
  }
</style>
