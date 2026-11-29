<script lang="ts">
  import type { Job, QueueSummary } from '../lib/api';
  import { formatQueueActivity } from '../lib/queueActivity';

  interface Props {
    summary: QueueSummary | null;
    notice: string | null;
    error: string | null;
    jobs?: Job[];
    variant?: 'strip' | 'banner';
  }

  let { summary, notice, error, jobs = [], variant = 'strip' }: Props = $props();

  const newestError = $derived.by(() => {
    if (!summary || (summary.failed <= 0 && summary.retrying <= 0)) return null;
    const message = summary.recentErrors[0]?.errorMessage?.trim();
    return message ? message : null;
  });

  const activity = $derived(formatQueueActivity(summary, jobs));

  const bannerLine = $derived.by(() => activity || notice || null);
  const visible = $derived(Boolean(activity || newestError || notice || error));
</script>

{#if visible}
  {#if variant === 'banner'}
    <div class="queue queue--banner" aria-live="polite">
      {#if bannerLine}
        <p class="queue__line">{bannerLine}</p>
      {/if}
      {#if newestError || error}
        <p class="queue__error" role="alert">{newestError ?? error}</p>
      {/if}
    </div>
  {:else}
    <div class="queue" aria-live="polite">
      {#if activity}
        <p class="queue__line">{activity}</p>
      {/if}
      {#if newestError}
        <p class="queue__error" role="alert">{newestError}</p>
      {/if}
      {#if notice}
        <p class="queue__line">{notice}</p>
      {/if}
      {#if error}
        <p class="queue__error" role="alert">{error}</p>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .queue {
    grid-column: 1 / -1;
    padding: 8px 16px;
    background: var(--surface);
    border-bottom: 1px solid var(--separator);
  }

  .queue--banner {
    grid-column: unset;
    padding: 10px 12px;
    border: none;
    border-radius: var(--radius);
    background: var(--accent-soft);
    border-bottom: none;
  }

  .queue__line,
  .queue__error {
    margin: 0;
    font-size: 13px;
    line-height: 1.4;
  }

  .queue__line + .queue__line,
  .queue__line + .queue__error,
  .queue__error + .queue__line,
  .queue__error + .queue__error {
    margin-top: 4px;
  }

  .queue__line {
    color: var(--ink);
  }

  .queue__error {
    color: var(--danger);
  }
</style>