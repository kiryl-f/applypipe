<script lang="ts">
  import type { Job } from '../lib/api';
  import { fitLabel, formatMatchReason, statusLabel } from '../lib/searchPresentation';

  interface Props {
    job: Job;
    active: boolean;
    fresh: boolean;
    writing: boolean;
    busy: boolean;
    onselect: (id: number) => void;
    onsave: (job: Job) => void;
    onpass: (job: Job) => void;
  }

  let { job, active, fresh, writing, busy, onselect, onsave, onpass }: Props = $props();

  const reason = $derived(formatMatchReason(job.matchReasons));
  const place = $derived.by(() => {
    const company = job.company?.trim() || 'Unknown company';
    const location = job.location?.trim();
    const parts = [location ? `${company} · ${location}` : company];
    if (job.status !== 'new') parts.push(statusLabel(job.status));
    return parts.join(' · ');
  });
  const showWriting = $derived(writing && job.status !== 'new');
</script>

<li id="role-{job.id}" class="jobitem" class:active aria-current={active ? 'true' : undefined}>
  <button class="jobitem__open" type="button" onclick={() => onselect(job.id)}>
    <span class="jobitem__title">
      {job.title}
      {#if fresh}<span class="jobitem__new">New</span>{/if}
    </span>
    <span class="jobitem__company">{place}</span>
    {#if showWriting}
      <span class="jobitem__reason">Writing cover letter…</span>
    {:else if job.fitState === 'pending'}
      <span class="jobitem__reason jobitem__reason--pending">Checking fit…</span>
    {:else if job.fit}
      <span class="jobitem__reason" class:jobitem__reason--weak={job.fit.verdict === 'weak'}>
        {fitLabel(job.fit.verdict)} · {job.fit.summary}
      </span>
    {:else if reason}
      <span class="jobitem__reason">{reason}</span>
    {/if}
  </button>
  <div class="jobitem__actions">
    <button
      class="jobitem__action"
      type="button"
      disabled={busy || job.status === 'saved'}
      aria-label="Save {job.title}"
      onclick={() => onsave(job)}
    >
      Save
    </button>
    <button
      class="jobitem__action"
      type="button"
      disabled={busy || job.status === 'passed'}
      aria-label="Pass {job.title}"
      onclick={() => onpass(job)}
    >
      Pass
    </button>
  </div>
</li>

<style>
  .jobitem {
    position: relative;
    border-bottom: 1px solid var(--separator);
    border-left: 3px solid transparent;
  }

  .jobitem.active {
    border-left-color: var(--accent-line);
    background: var(--accent-soft);
  }

  .jobitem__open {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    text-align: left;
    font: inherit;
    padding: 8px 120px 8px 9px;
    border: none;
    border-radius: 0;
    background: transparent;
    cursor: pointer;
  }

  @media (hover: hover) and (pointer: fine) {
    .jobitem__open:hover {
      background: var(--surface-sunken);
    }

    .jobitem.active .jobitem__open:hover {
      background: transparent;
    }
  }

  .jobitem__open:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: -1px;
  }

  .jobitem__title {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink);
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .jobitem__new {
    display: inline-block;
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.02em;
    vertical-align: 1px;
  }

  .jobitem.active .jobitem__new {
    background: var(--surface);
  }

  .jobitem__company {
    font-size: 13px;
    color: var(--ink-muted);
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .jobitem__reason {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink);
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .jobitem__reason--pending {
    font-weight: 400;
    color: var(--ink-muted);
  }

  .jobitem__reason--weak {
    font-weight: 400;
    color: var(--ink-faint);
  }

  .jobitem__actions {
    position: absolute;
    top: 6px;
    right: 8px;
    z-index: 1;
    display: flex;
    gap: 4px;
  }

  .jobitem__action {
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.2;
    padding: 4px 8px;
    border-radius: var(--radius);
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
  }

  .jobitem__action:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .jobitem__action:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: 2px;
  }

  @media (hover: hover) and (pointer: fine) {
    .jobitem__actions {
      opacity: 0;
      pointer-events: none;
    }

    .jobitem:hover .jobitem__actions,
    .jobitem:focus-within .jobitem__actions {
      opacity: 1;
      pointer-events: auto;
    }
  }

</style>
