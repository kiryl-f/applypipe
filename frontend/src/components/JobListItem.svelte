<script lang="ts">
  import type { Job } from '../lib/api';
  import { chunkBody } from '../lib/cvText';
  import { fitFailureMessage, formatAge, formatMatchReason } from '../lib/searchPresentation';

  interface Props {
    job: Job;
    active: boolean;
    fresh: boolean;
    writing: boolean;
    busy: boolean;
    cvMode: boolean;
    scoreTitle: string;
    onselect: (id: number) => void;
    onsave: (job: Job) => void;
    onpass: (job: Job) => void;
  }

  let { job, active, fresh, writing, busy, cvMode, scoreTitle, onselect, onsave, onpass }: Props = $props();

  const age = $derived(formatAge(job.postedAt, job.createdAt));
  const company = $derived(job.company?.trim() || 'Unknown company');
  const location = $derived(job.location?.trim() || '');
  const scored = $derived(job.fit !== null && job.fitState !== 'pending' && job.fitState !== 'failed');
  const showBadge = $derived(job.fitState === 'pending' || job.fitState === 'failed' || scored);
  const low = $derived(scored && job.fit !== null && job.fit.level <= 2);
  const why = $derived.by(() => {
    if (cvMode) return '';
    if (writing && job.status !== 'new') return 'Writing cover letter…';
    if (job.fitState === 'pending') return 'Checking fit…';
    if (job.fitState === 'failed') return fitFailureMessage(job.fitFailure);
    if (scored && job.fit) return job.fit.summary;
    return formatMatchReason(job.matchReasons) ?? '';
  });
  const cvSnippet = $derived(
    job.cvMatch ? chunkBody(job.cvMatch.chunk.heading, job.cvMatch.chunk.text) : ''
  );
  const badgeLabel = $derived.by(() => {
    if (job.fitState === 'pending') return 'Checking fit';
    if (job.fitState === 'failed') return fitFailureMessage(job.fitFailure);
    return job.fit ? `${job.fit.level}` : '';
  });
</script>

<li id="role-{job.id}" class="row" class:row--low={low} aria-current={active ? 'true' : undefined}>
  {#if showBadge}
    <span
      class="badge"
      data-level={scored && job.fit ? String(job.fit.level) : job.fitState}
      aria-label={badgeLabel}
    >
      {#if job.fitState === 'pending'}
        …
      {:else if job.fitState === 'failed'}
        !
      {:else}
        {job.fit?.level}
      {/if}
    </span>
  {:else}
    <span class="row__spacer" aria-hidden="true"></span>
  {/if}
  <button class="row__open" type="button" onclick={() => onselect(job.id)}>
    <span class="row__title">{job.title}</span>
  </button>
  <span class="row__age">
    {#if fresh}<b>New</b>{/if}{#if fresh && age}{' · '}{/if}{age}
  </span>
  <span class="row__meta">{company}{#if location}&nbsp;· {location}{/if}</span>
  {#if cvMode}
    <span class="row__why">
      {#if job.cvMatch}
        <span class="row__score" title={scoreTitle}>CV {job.cvMatch.score.toFixed(2)}</span>{#if cvSnippet}&nbsp;· {cvSnippet}{/if}
      {:else}
        Not matched yet
      {/if}
    </span>
  {:else}
    <span class="row__why">{why}</span>
  {/if}
  <div class="row__actions">
    {#if job.status !== 'saved'}
      <button class="btn btn--ghost" type="button" disabled={busy} aria-label="Save {job.title}" onclick={() => onsave(job)}>
        Save
      </button>
    {/if}
    {#if job.status !== 'passed'}
      <button class="btn btn--ghost" type="button" disabled={busy} aria-label="Pass {job.title}" onclick={() => onpass(job)}>
        Pass
      </button>
    {/if}
  </div>
</li>

<style>
  .row {
    position: relative;
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr) auto;
    grid-template-rows: auto auto auto;
    column-gap: 12px;
    row-gap: 2px;
    align-items: start;
    padding: var(--row-pad) 12px;
    border-bottom: 1px solid var(--line);
    border-left: 3px solid transparent;
  }

  .row[aria-current='true'] {
    background: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .badge,
  .row__spacer {
    grid-column: 1;
    grid-row: 1 / span 3;
  }

  .row__spacer {
    width: 34px;
    height: 34px;
  }

  .row__open {
    grid-column: 2;
    grid-row: 1;
    display: block;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
    color: inherit;
  }

  .row__open::after {
    content: '';
    position: absolute;
    inset: 0;
  }

  .row__title {
    display: block;
    font-weight: 600;
    font-size: 14px;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row--low .row__title {
    font-weight: 500;
    color: var(--ink-2);
  }

  .row__age {
    grid-column: 3;
    grid-row: 1;
    color: var(--ink-3);
    font-size: 12px;
    white-space: nowrap;
  }

  .row__age b {
    color: var(--good);
    font-weight: 600;
  }

  .row__meta,
  .row__why {
    grid-column: 2 / -1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .row__meta {
    grid-row: 2;
    color: var(--ink-2);
    font-size: 13px;
  }

  .row__why {
    grid-row: 3;
    color: var(--ink-3);
    font-size: 13px;
    min-height: 1.3em;
  }

  .row__score {
    font-family: var(--font-mono);
  }

  .row__actions {
    display: none;
  }

  @media (hover: hover) and (pointer: fine) {
    .row:hover {
      background: var(--panel-2);
    }

    .row__actions {
      display: flex;
      position: absolute;
      z-index: 1;
      top: var(--row-pad);
      right: 8px;
      gap: 4px;
      opacity: 0;
      pointer-events: none;
    }

    .row:hover .row__actions,
    .row:focus-within .row__actions {
      opacity: 1;
      pointer-events: auto;
    }

    .row__actions .btn {
      padding: 2px 8px;
      background: var(--panel);
    }
  }
</style>
