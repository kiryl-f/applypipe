<script lang="ts">
  import type { SearchProgress, SearchRun, SourceSummary } from '../lib/api';
  import { ROUTES } from '../lib/routes';
  import { explainRun, sourceSummaryLine } from '../lib/searchPresentation';

  interface Props {
    run: SearchRun | null;
    searching: boolean;
    progress: SearchProgress | null;
  }

  let { run, searching, progress }: Props = $props();

  const explanation = $derived(!searching && run ? explainRun(run) : null);
  const rows = $derived<SourceSummary[]>(searching ? (progress?.summaries ?? []) : (run?.summaries ?? []));
  const locations = $derived(searching ? (progress?.locations ?? []) : (run?.locations ?? []));
  const visible = $derived(searching || explanation !== null);
</script>

{#if visible}
  <div class="run">
    {#if searching}
      <p class="run__headline">
        {progress ? `Searching ${progress.source} (${progress.index} of ${progress.total})…` : 'Searching…'}
      </p>
    {:else if explanation}
      <p class="run__headline" class:run__headline--error={explanation.headlineError}>{explanation.headline}</p>
      {#if explanation.details.length > 0}
        <ul class="run__notes">
          {#each explanation.details as detail, index (index)}
            <li class:run__row--error={detail.error}>{detail.text}</li>
          {/each}
        </ul>
      {/if}
    {/if}
    {#if rows.length > 0}
      <ul class="run__sources">
        {#each rows as row, index (`${row.source}-${index}`)}
          <li class="run__row" class:run__row--error={row.errors > 0 && row.fetched === 0}>
            <p>{sourceSummaryLine(row, locations)}</p>
            {#if row.nearMisses.length > 0}
              <ul class="run__misses">
                {#each row.nearMisses as miss (`${miss.reason}-${miss.title}-${miss.detail}`)}
                  <li>{miss.title} — {miss.detail}</li>
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <a class="run__edit" href={ROUTES.profile} data-router-link>Edit search settings</a>
  </div>
{/if}

<style>
  .run {
    font-size: 13px;
    line-height: 1.4;
  }

  .run__headline {
    margin: 0;
    color: var(--ink);
    font-weight: 600;
  }

  .run__headline--error {
    color: var(--danger);
  }

  .run__sources,
  .run__notes,
  .run__misses {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .run__notes {
    color: var(--ink-2);
  }

  .run__row {
    color: var(--ink);
  }

  .run__row p {
    margin: 0;
  }

  .run__row--error {
    color: var(--danger);
  }

  .run__misses {
    margin-top: 4px;
    color: var(--ink-2);
    font-weight: 400;
  }

  .run__edit {
    display: inline-block;
    margin-top: 10px;
    color: var(--accent);
    font-weight: 600;
  }
</style>
