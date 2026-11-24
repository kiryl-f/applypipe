<script lang="ts">
  import type { QueueSummary } from '../lib/api';

  interface Props {
    summary: QueueSummary | null;
    notice: string | null;
    error: string | null;
  }

  let { summary, notice, error }: Props = $props();

  const newestError = $derived.by(() => {
    if (!summary || (summary.failed <= 0 && summary.retrying <= 0)) return null;
    const message = summary.recentErrors[0]?.errorMessage?.trim();
    return message ? message : null;
  });

  const searching = $derived((summary?.tasks ?? []).some((task) => task.type === 'search'));

  const searchLine = $derived.by(() => {
    const run = summary?.lastSearch;
    if (!run || run.summaries.length === 0) return null;
    const saved = run.summaries.reduce((sum, item) => sum + item.saved, 0);
    const failed = run.summaries.filter((item) => item.errors > 0).length;
    const parts = [`Last search saved ${saved}`];
    if (failed > 0) parts.push(`${failed} ${failed === 1 ? 'source' : 'sources'} failed`);
    if (run.notes[0]) parts.push(run.notes[0]);
    return parts.join(' · ');
  });
</script>

<div class="queue" aria-live="polite">
  {#if summary}
    <p class="queue__counts">
      <span>{summary.pending} waiting</span>
      <span class="queue__dot" aria-hidden="true">·</span>
      <span class:queue__retrying={summary.retrying > 0}>{summary.retrying} retrying</span>
      <span class="queue__dot" aria-hidden="true">·</span>
      <span>{summary.processing} running</span>
      <span class="queue__dot" aria-hidden="true">·</span>
      <span class:queue__failed={summary.failed > 0}>{summary.failed} failed</span>
    </p>
  {:else if !error}
    <p class="queue__counts">Checking the queue…</p>
  {/if}

  {#if searching}
    <p class="queue__notice">Searching company boards…</p>
  {/if}

  {#if searchLine}
    <p class="queue__note">{searchLine}</p>
  {/if}

  {#if newestError}
    <p class="queue__error" role="alert">{newestError}</p>
  {/if}

  {#if notice}
    <p class="queue__notice">{notice}</p>
  {/if}

  {#if error}
    <p class="queue__error" role="alert">{error}</p>
  {/if}
</div>

<style>
  .queue {
    grid-column: 1 / -1;
    padding: 8px 16px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }

  .queue__counts {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--ink-muted);
  }

  .queue__dot {
    margin: 0 6px;
    color: var(--ink-faint);
  }

  .queue__retrying {
    color: var(--ink);
  }

  .queue__failed {
    color: var(--danger);
  }

  .queue__notice,
  .queue__error {
    margin: 4px 0 0;
    font-size: 13px;
  }

  .queue__note {
    margin: 4px 0 0;
    color: var(--ink-faint);
    font-size: 12px;
    line-height: 1.4;
  }

  .queue__notice {
    color: var(--ink);
  }

  .queue__error {
    color: var(--danger);
  }
</style>
