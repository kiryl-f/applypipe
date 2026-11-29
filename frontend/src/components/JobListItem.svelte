<script lang="ts">
  import type { Job, JobStatus } from '../lib/api';

  interface Props {
    job: Job;
    active: boolean;
    writing: boolean;
    formatWhen: (postedAt: string | null, createdAt: string) => string;
    sourceLabel: (value: string | null) => string;
    statusLabel: (value: JobStatus) => string;
    onselect: (id: number) => void;
  }

  let { job, active, writing, formatWhen, sourceLabel, statusLabel, onselect }: Props = $props();

  const hasLetter = $derived(Boolean((job.coverLetter ?? '').trim()));
  const letterLabel = $derived(
    writing ? 'Writing cover letter…' : hasLetter ? 'Cover letter ready' : 'Needs cover letter'
  );
  const statusHint = $derived(job.status !== 'new' ? statusLabel(job.status) : null);
</script>

<li>
  <button class="jobitem" class:active type="button" onclick={() => onselect(job.id)}>
    <span class="jobitem__title">{job.title}</span>
    <span class="jobitem__company">{job.company ?? 'Unknown'}</span>
    <span class="jobitem__meta">
      {letterLabel}
      {#if job.status === 'new' && job.matchScore > 0}
        · {job.matchScore} keyword {job.matchScore === 1 ? 'match' : 'matches'}
      {/if}
      {#if statusHint}
        · {statusHint}
      {/if}
    </span>
    <span class="jobitem__sub">
      {job.location || 'Location unknown'} · {formatWhen(job.postedAt, job.createdAt)} · {sourceLabel(job.source)}
    </span>
  </button>
</li>

<style>
  .jobitem {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    text-align: left;
    font: inherit;
    padding: 12px 14px 12px 11px;
    border: none;
    border-left: 3px solid transparent;
    border-bottom: 1px solid var(--separator);
    border-radius: 0;
    background: transparent;
    cursor: pointer;
    transition: background-color 100ms ease-out;
  }

  @media (hover: hover) and (pointer: fine) {
    .jobitem:hover {
      background: var(--surface-sunken);
    }
  }

  .jobitem.active {
    border-left-color: var(--accent-line);
    background: var(--accent-soft);
  }

  .jobitem:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: -1px;
  }

  .jobitem__title {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink);
    line-height: 1.25;
  }

  .jobitem__company {
    font-size: 14px;
    color: var(--ink-muted);
  }

  .jobitem__meta {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink);
    line-height: 1.35;
  }

  .jobitem__sub {
    font-size: 12px;
    color: var(--ink-faint);
    line-height: 1.35;
  }
</style>