<script lang="ts">
  import type { SearchRun } from '../lib/api';
  import { sourceDetail, visibleSearchNote } from '../lib/searchPresentation';

  interface Props {
    run: SearchRun | null;
    searching: boolean;
  }

  let { run, searching }: Props = $props();

  const notes = $derived((run?.notes ?? []).filter(visibleSearchNote));
  const visible = $derived(!searching && run !== null && (run.summaries.length > 0 || notes.length > 0));
</script>

{#if visible && run}
  <details class="run">
    <summary>Details</summary>
    {#if run.summaries.length > 0}
      <ul class="run__sources">
        {#each run.summaries as row, index (`${row.source}-${index}`)}
          <li class="run__row" class:run__row--error={row.errors > 0 && row.fetched === 0}>
            {sourceDetail(row)}
          </li>
        {/each}
      </ul>
    {/if}
    {#if notes.length > 0}
      <ul class="run__notes">
        {#each notes as note, index (index)}
          <li>{note}</li>
        {/each}
      </ul>
    {/if}
  </details>
{/if}

<style>
  .run {
    flex: 0 0 auto;
    min-width: 0;
    font-size: 13px;
    line-height: 1.4;
  }

  .run[open] {
    flex-basis: 100%;
  }

  .run summary {
    font-weight: 600;
    color: var(--ink);
    cursor: pointer;
  }

  .run__sources,
  .run__notes {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .run__row {
    color: var(--ink);
  }

  .run__row--error {
    color: var(--danger);
  }

  .run__notes {
    color: var(--ink-muted);
  }
</style>
