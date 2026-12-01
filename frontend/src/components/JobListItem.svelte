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
  </button>
  <div class="jobitem__meta">
    <span class="jobitem__company">{place}</span>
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
  </div>
  {#if showWriting}
    <span class="jobitem__reason">Writing cover letter…</span>
  {:else if job.fitState === 'pending'}
    <span class="jobitem__reason jobitem__reason--pending">Checking fit…</span>
  {:else if job.fit}
    <span class="jobitem__reason" class:jobitem__reason--quiet={job.fit.level <= 2}>
      {job.fit.level}/5 · {fitLabel(job.fit.level)} · {job.fit.summary}
    </span>
  {:else if reason}
    <span class="jobitem__reason">{reason}</span>
  {/if}
</li>

<style>
  /* The open button's ::after covers the whole row, so the row is one click
     target while Save / Pass sit above it on the company line. Only that line,
     which never wraps, gives up width for them; the title keeps the full row. */
  .jobitem {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 12px 8px 9px;
    border-bottom: 1px solid var(--separator);
    border-left: 3px solid transparent;
  }

  .jobitem.active {
    border-left-color: var(--accent-line);
    background: var(--accent-soft);
  }

  .jobitem__open {
    display: block;
    width: 100%;
    text-align: left;
    font: inherit;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    cursor: pointer;
  }

  .jobitem__open::after {
    content: '';
    position: absolute;
    inset: 0;
  }

  .jobitem__open:focus-visible {
    outline: none;
  }

  .jobitem__open:focus-visible::after {
    outline: 1px solid var(--ink);
    outline-offset: -1px;
  }

  .jobitem__title {
    display: block;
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

  .jobitem__meta {
    position: relative;
    min-width: 0;
    min-height: 26px;
    display: flex;
    align-items: center;
    padding-right: 112px;
  }

  .jobitem__company {
    min-width: 0;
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
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .jobitem__reason--pending {
    font-weight: 400;
    color: var(--ink-muted);
  }

  .jobitem__reason--quiet {
    font-weight: 400;
    font-size: 12px;
    color: var(--ink-faint);
  }

  .jobitem__actions {
    position: absolute;
    top: 50%;
    right: 0;
    transform: translateY(-50%);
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
    .jobitem:hover {
      background: var(--surface-sunken);
    }

    .jobitem.active:hover {
      background: var(--accent-soft);
    }

    .jobitem__meta {
      min-height: 0;
      padding-right: 0;
    }

    .jobitem__action {
      padding: 2px 8px;
    }

    .jobitem__actions {
      opacity: 0;
      pointer-events: none;
    }

    .jobitem:hover .jobitem__meta,
    .jobitem:focus-within .jobitem__meta {
      padding-right: 112px;
    }

    .jobitem:hover .jobitem__actions,
    .jobitem:focus-within .jobitem__actions {
      opacity: 1;
      pointer-events: auto;
    }
  }
</style>
