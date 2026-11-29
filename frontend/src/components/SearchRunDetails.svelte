<script lang="ts">
  import type { SearchRun, SourceSummary } from '../lib/api';

  interface Props {
    run: SearchRun | null;
    searching: boolean;
  }

  let { run, searching }: Props = $props();

  const visible = $derived(
    !searching && run !== null && (run.summaries.length > 0 || run.notes.length > 0),
  );

  function sourceTitle(source: string): string {
    const [kind, ...rest] = source.split(':');
    const token = rest.join(':').trim();
    let label = kind;
    switch (kind) {
      case 'greenhouse':
        label = 'Greenhouse';
        break;
      case 'lever':
        label = 'Lever';
        break;
      case 'ashby':
        label = 'Ashby';
        break;
      case 'adzuna':
        label = 'Adzuna';
        break;
      case 'manual':
        label = 'Pasted';
        break;
      default:
        label = kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : 'Source';
    }
    return token ? `${label} · ${token}` : label;
  }

  function countLine(row: SourceSummary): string {
    if (row.errors > 0 && row.fetched === 0 && row.saved === 0 && row.skipped === 0) {
      return row.errors === 1 ? 'Failed' : `${row.errors} errors`;
    }
    const parts = [`${row.fetched} fetched`, `${row.saved} saved`];
    if (row.skipped > 0) parts.push(`${row.skipped} skipped`);
    if (row.errors > 0) parts.push(row.errors === 1 ? '1 error' : `${row.errors} errors`);
    return parts.join(' · ');
  }
</script>

{#if visible && run}
  <section class="run" aria-label="Last search by source">
    {#if run.summaries.length > 0}
      <ul class="run__sources">
        {#each run.summaries as row, index (`${row.source}-${index}`)}
          <li class="run__row" class:run__row--error={row.errors > 0}>
            <span class="run__source">{sourceTitle(row.source)}</span>
            <span class="run__counts">{countLine(row)}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if run.notes.length > 0}
      <ul class="run__notes">
        {#each run.notes as note, index (index)}
          <li>{note}</li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .run {
    display: flex;
    flex-direction: column;
    gap: 8px;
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

  .run__row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    font-size: 13px;
    line-height: 1.4;
  }

  .run__source {
    color: var(--ink);
    font-weight: 600;
    min-width: 0;
  }

  .run__counts {
    color: var(--ink-muted);
    text-align: right;
    flex-shrink: 0;
  }

  .run__row--error .run__counts {
    color: var(--danger);
  }

  .run__notes {
    color: var(--ink-muted);
    font-size: 13px;
    line-height: 1.4;
  }

  @media (max-width: 800px) {
    .run__row {
      flex-direction: column;
      align-items: flex-start;
      gap: 0;
    }

    .run__counts {
      text-align: left;
    }
  }
</style>
