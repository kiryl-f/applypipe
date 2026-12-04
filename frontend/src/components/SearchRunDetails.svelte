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
  <div class="run">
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
  </div>
{/if}

<style>
  .run {
    font-size: 13px;
    line-height: 1.4;
  }

  .run__sources,
  .run__notes {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .run__notes {
    margin-top: 8px;
    color: var(--ink-2);
  }

  .run__row {
    color: var(--ink);
  }

  .run__row--error {
    color: var(--danger);
  }
</style>
