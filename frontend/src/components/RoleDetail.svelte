<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    deleteJob,
    requestCoverLetter,
    updateCoverLetter,
    updateJobDetails,
    type Job,
    type JobStatus,
  } from '../lib/api';
  import { descriptionBlocks } from '../lib/descriptionBlocks';
  import {
    fitFailureMessage,
    fitLabel,
    formatAgo,
    formatMatchReason,
    formatWhen,
    sourceAttribution,
    sourceLabel,
  } from '../lib/searchPresentation';
  import CvMatch from './CvMatch.svelte';
  import InlineFeedback from './InlineFeedback.svelte';

  interface Props {
    job: Job;
    writing: boolean;
    statusBusy: boolean;
    canGoBack: boolean;
    onback: () => void;
    onstatus: (status: JobStatus) => Promise<void>;
    onchange: (job: Job) => void;
    onremove: (id: number) => void;
    onqueued: () => void;
    ondirty: (dirty: boolean) => void;
  }

  let { job, writing, statusBusy, canGoBack, onback, onstatus, onchange, onremove, onqueued, ondirty }: Props =
    $props();

  let alive = true;
  onDestroy(() => {
    alive = false;
    ondirty(false);
  });

  let letterDraft = $state('');
  let savedLetter = $state('');
  let pendingGenerated = $state<string | null>(null);
  let ignoredServerLetter = $state<string | null>(null);
  let saving = $state(false);
  let letterError = $state<string | null>(null);

  let descriptionDraft = $state('');
  let savedDescription = $state('');
  let notesDraft = $state('');
  let savedNotes = $state('');
  let seeded = false;
  let editingDescription = $state(false);
  let detailsSaving = $state(false);
  let deleting = $state(false);
  let section = $state<'desc' | 'letter' | 'notes'>('desc');

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let feedback = $state<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null);

  const dirty = $derived(letterDraft !== savedLetter);
  const descriptionDirty = $derived(descriptionDraft !== savedDescription);
  const notesDirty = $derived(notesDraft !== savedNotes);
  const detailsDirty = $derived(descriptionDirty || notesDirty);
  const reason = $derived(formatMatchReason(job.matchReasons));
  const blocks = $derived(descriptionBlocks(descriptionDraft));
  const stateText = $derived.by(() => {
    if (job.status === 'saved') return 'Saved';
    if (job.status === 'passed') return 'Passed';
    if (job.status === 'applied') {
      const when = job.appliedAt ? formatAgo(job.appliedAt) : '';
      return when ? `Applied ${when}` : 'Applied';
    }
    return 'In your inbox';
  });
  const posted = $derived.by(() => {
    const when = formatWhen(job.postedAt, job.createdAt);
    if (!when) return '';
    if (when === 'Today') return 'Posted today';
    if (when === 'Yesterday') return 'Posted yesterday';
    return `Posted ${when}`;
  });
  const letterState = $derived.by(() => {
    if (writing) return 'Writing…';
    if (dirty) return 'Unsaved changes';
    if (savedLetter.trim()) return 'Saved';
    return 'Not written yet';
  });
  const hasLetter = $derived(Boolean(letterDraft.trim() || savedLetter.trim()));

  $effect(() => {
    ondirty(dirty || detailsDirty);
  });

  $effect.pre(() => {
    const nextLetter = job.coverLetter ?? '';
    const nextDescription = job.description ?? '';
    const nextNotes = job.notes ?? '';
    if (!seeded) {
      letterDraft = nextLetter;
      savedLetter = nextLetter;
      descriptionDraft = nextDescription;
      savedDescription = nextDescription;
      notesDraft = nextNotes;
      savedNotes = nextNotes;
      seeded = true;
      return;
    }

    const ignored = untrack(() => ignoredServerLetter);
    if (untrack(() => letterDraft) === untrack(() => savedLetter)) {
      letterDraft = nextLetter;
      savedLetter = nextLetter;
      if (nextLetter.trim()) pendingGenerated = null;
    } else if (nextLetter !== untrack(() => savedLetter) && nextLetter.trim().length > 0 && nextLetter !== ignored) {
      pendingGenerated = nextLetter;
    }

    if (untrack(() => descriptionDraft) === untrack(() => savedDescription)) {
      descriptionDraft = nextDescription;
      savedDescription = nextDescription;
    }
    if (untrack(() => notesDraft) === untrack(() => savedNotes)) {
      notesDraft = nextNotes;
      savedNotes = nextNotes;
    }
  });

  function showFeedback(tone: 'success' | 'error' | 'info', message: string): void {
    feedback = { tone, message };
  }

  async function setStatus(next: JobStatus): Promise<void> {
    if (statusBusy || job.status === next) return;
    letterError = null;
    try {
      await onstatus(next);
    } catch (err) {
      if (!alive) return;
      const message = err instanceof Error ? err.message : 'Failed to update status';
      letterError = message;
      showFeedback('error', message);
    }
  }

  async function saveDetails(): Promise<void> {
    if (!detailsDirty || detailsSaving) return;
    const id = job.id;
    detailsSaving = true;
    try {
      const updated = await updateJobDetails(id, {
        description: descriptionDraft,
        notes: notesDraft,
      });
      descriptionDraft = updated.description ?? '';
      savedDescription = descriptionDraft;
      notesDraft = updated.notes;
      savedNotes = notesDraft;
      editingDescription = false;
      onchange(updated);
      showFeedback('success', 'Role details saved');
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'Failed to save role details');
    } finally {
      detailsSaving = false;
    }
  }

  async function removeRole(): Promise<void> {
    if (deleting) return;
    const title = job.title || 'this role';
    if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
    const id = job.id;
    deleting = true;
    try {
      await deleteJob(id);
      onremove(id);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'Failed to delete role');
      deleting = false;
    }
  }

  async function saveCoverLetter(): Promise<void> {
    if (!dirty || saving) return;
    const id = job.id;
    saving = true;
    letterError = null;
    try {
      const text = await updateCoverLetter(id, letterDraft);
      savedLetter = text;
      letterDraft = text;
      pendingGenerated = null;
      onchange({ ...job, coverLetter: text });
      showFeedback('success', 'Cover letter saved');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save cover letter';
      letterError = message;
      showFeedback('error', message);
    } finally {
      saving = false;
    }
  }

  async function writeCoverLetter(): Promise<void> {
    if (writing) return;
    const hasText = Boolean(savedLetter.trim() || letterDraft.trim());
    if (hasText) {
      const message = dirty
        ? 'You have unsaved edits. Write a new cover letter anyway? Your edits stay until you choose the new letter.'
        : 'Replace the current cover letter with a new one?';
      if (!window.confirm(message)) return;
    }
    letterError = null;
    try {
      await requestCoverLetter(job.id);
      ignoredServerLetter = null;
      showFeedback('info', 'Cover letter queued');
      onqueued();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to write cover letter';
      letterError = message;
      showFeedback('error', message);
    }
  }

  function useGenerated(): void {
    if (pendingGenerated === null) return;
    const text = pendingGenerated;
    letterDraft = text;
    savedLetter = text;
    pendingGenerated = null;
    ignoredServerLetter = null;
    onchange({ ...job, coverLetter: text });
  }

  function keepEdits(): void {
    ignoredServerLetter = pendingGenerated;
    pendingGenerated = null;
  }

  async function copyCoverLetter(): Promise<void> {
    if (!letterDraft) return;
    const ok = await writeClipboard(letterDraft);
    if (!ok) return;
    copied = true;
    showFeedback('success', 'Copied to clipboard');
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = false;
    }, 2000);
  }

  async function writeClipboard(text: string): Promise<boolean> {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through for plain HTTP, such as a Raspberry Pi on the local network.
      }
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
</script>

<div class="bar">
  {#if canGoBack}
    <button class="btn btn--ghost back" type="button" onclick={onback}>‹ List</button>
  {/if}
  <span class="bar__state">{stateText}</span>
  {#if job.status === 'new'}
    <button class="btn btn--ghost" type="button" disabled={statusBusy} onclick={() => setStatus('passed')}>
      Pass <kbd>P</kbd>
    </button>
    <button class="btn btn--ghost" type="button" disabled={statusBusy} onclick={() => setStatus('saved')}>
      Save <kbd>S</kbd>
    </button>
  {:else if job.status === 'saved'}
    <button class="btn btn--ghost" type="button" disabled={statusBusy} onclick={() => setStatus('passed')}>
      Pass <kbd>P</kbd>
    </button>
    <button class="btn btn--ghost" type="button" disabled={statusBusy} onclick={() => setStatus('applied')}>
      Mark applied <kbd>A</kbd>
    </button>
  {:else if job.status === 'applied'}
    <button class="btn btn--ghost" type="button" disabled={statusBusy} onclick={() => setStatus('saved')}>
      Move back to Saved
    </button>
  {:else}
    <button class="btn btn--ghost" type="button" disabled={statusBusy} onclick={() => setStatus('new')}>
      Restore to Inbox
    </button>
  {/if}
  {#if job.url}
    {@const via = sourceAttribution(job.source)}
    <a class="btn btn--primary" href={job.url} target="_blank" rel={via ? 'noopener' : 'noreferrer'}>Open posting</a>
    {#if via}
      <a class="via" href={job.url} target="_blank" rel="noopener">{via}</a>
    {/if}
  {/if}
</div>

<article class="doc">
  <InlineFeedback
    tone={feedback?.tone ?? 'info'}
    message={feedback?.message ?? null}
    ondismiss={() => (feedback = null)}
  />

  <h1>{job.title}</h1>
  <p class="meta">
    <span>{job.company ?? 'Unknown company'}</span>
    {#if job.location}<span>{job.location}</span>{/if}
    {#if posted}<span>{posted}</span>{/if}
    <span>{sourceLabel(job.source)}</span>
  </p>

  {#if job.fitState === 'pending'}
    <section class="fit fit--pending">Checking fit…</section>
  {:else if job.fitState === 'failed'}
    <section class="fit fit--pending">{fitFailureMessage(job.fitFailure)}</section>
  {:else if job.fit}
    <section class="fit" aria-label="CV fit">
      <div class="fit__head">
        <span class="badge" data-level={String(job.fit.level)}>{job.fit.level}</span>
        <div>
          <div class="fit__label">{fitLabel(job.fit.level)}</div>
          <p class="fit__sum">{job.fit.summary}</p>
        </div>
      </div>
      <div class="fit__cols">
        <div class="fit__col fit__col--yes">
          <h3>Your CV shows</h3>
          {#if job.fit.strengths.length > 0}
            <ul>
              {#each job.fit.strengths as item, index (index)}
                <li>✓ {item}</li>
              {/each}
            </ul>
          {:else}
            <p>Nothing the posting asks for.</p>
          {/if}
        </div>
        <div class="fit__col fit__col--no">
          <h3>Not in your CV</h3>
          {#if job.fit.gaps.length > 0}
            <ul>
              {#each job.fit.gaps as item, index (`gap-${index}`)}
                <li>– {item}</li>
              {/each}
            </ul>
          {:else}
            <p>No gaps found.</p>
          {/if}
        </div>
      </div>
    </section>
  {:else if reason}
    <p class="matched">{reason}</p>
  {/if}

  <CvMatch jobId={job.id} />

  <div class="sections" role="tablist">
    <button class="sec" type="button" role="tab" aria-selected={section === 'desc'} onclick={() => (section = 'desc')}>
      Description
      {#if descriptionDraft.trim()}<span class="sec__dot" aria-hidden="true"></span>{/if}
    </button>
    <button class="sec" type="button" role="tab" aria-selected={section === 'letter'} onclick={() => (section = 'letter')}>
      Cover letter
      {#if hasLetter}<span class="sec__dot" aria-hidden="true"></span>{/if}
    </button>
    <button class="sec" type="button" role="tab" aria-selected={section === 'notes'} onclick={() => (section = 'notes')}>
      Notes
      {#if notesDraft.trim()}<span class="sec__dot" aria-hidden="true"></span>{/if}
    </button>
  </div>

  {#if section === 'desc'}
    <div class="section__bar">
      <button class="btn btn--text" type="button" onclick={() => (editingDescription = !editingDescription)}>
        {editingDescription ? 'Done' : 'Edit'}
      </button>
      {#if descriptionDirty}
        <button class="btn btn--primary" type="button" onclick={saveDetails} disabled={detailsSaving}>
          {detailsSaving ? 'Saving…' : 'Save'}
        </button>
      {/if}
    </div>
    {#if editingDescription}
      <textarea
        class="editor"
        aria-label="Description"
        bind:value={descriptionDraft}
        placeholder="Paste the role description. Cover letters use this text."
      ></textarea>
    {:else if blocks.length > 0}
      <div class="prose">
        {#each blocks as block, index (index)}
          {#if block.type === 'heading'}
            <h2>{block.text}</h2>
          {:else if block.type === 'paragraph'}
            <p>{block.text}</p>
          {:else}
            <ul>
              {#each block.items as item, itemIndex (`item-${itemIndex}`)}
                <li>{item}</li>
              {/each}
            </ul>
          {/if}
        {/each}
      </div>
    {:else}
      <p class="empty">No description yet.</p>
    {/if}
  {:else if section === 'letter'}
    {#if pendingGenerated}
      <div class="banner">
        <p>A new cover letter is ready. Your unsaved edits are still in the editor.</p>
        <div class="banner__actions">
          <button class="btn btn--primary" type="button" onclick={useGenerated}>Use new letter</button>
          <button class="btn btn--text" type="button" onclick={keepEdits}>Keep my edits</button>
        </div>
      </div>
    {/if}
    {#if letterError}
      <p class="form-error" role="alert">{letterError}</p>
    {/if}
    {#if !hasLetter}
      <div class="letter-empty">
        <p>
          {writing
            ? 'Writing a cover letter from your resume…'
            : 'No cover letter yet. It is written from your CV and this description.'}
        </p>
        <button
          class="btn btn--primary"
          class:btn--busy={writing}
          type="button"
          onclick={writeCoverLetter}
          disabled={writing || saving}
        >
          {writing ? 'Writing…' : 'Write cover letter'}
        </button>
      </div>
    {:else}
      <div class="pane">
        <div class="pane__bar">
          <p>{letterState}</p>
          <button
            class="btn btn--text"
            class:btn--busy={writing}
            type="button"
            onclick={writeCoverLetter}
            disabled={writing || saving}
          >
            {writing ? 'Writing…' : 'Write again'}
          </button>
          {#if dirty}
            <button class="btn btn--ghost" class:btn--busy={saving} type="button" onclick={saveCoverLetter} disabled={saving}>
              {saving ? 'Saving…' : 'Save edits'}
            </button>
          {/if}
          <button class="btn btn--ghost" type="button" onclick={copyCoverLetter} disabled={!letterDraft}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <textarea class="editor editor--letter" aria-label="Cover letter" bind:value={letterDraft}></textarea>
      </div>
    {/if}
  {:else}
    <div class="pane pane--notes">
      <textarea
        class="editor editor--notes"
        aria-label="Notes"
        bind:value={notesDraft}
        placeholder="Interview times, contacts, follow-ups."
      ></textarea>
      <div class="pane__bar pane__bar--notes">
        <button class="btn btn--primary" type="button" onclick={saveDetails} disabled={!notesDirty || detailsSaving}>
          {detailsSaving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div class="danger">
        <button class="btn btn--text" type="button" onclick={removeRole} disabled={deleting || detailsSaving}>
          {deleting ? 'Deleting…' : 'Delete role'}
        </button>
      </div>
    </div>
  {/if}
</article>

<style>
  .bar {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 24px;
    background: color-mix(in srgb, var(--bg) 88%, transparent);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--line);
  }

  .bar__state {
    color: var(--ink-2);
    font-size: 13px;
    margin-right: auto;
  }

  .via {
    color: var(--accent);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    flex: none;
  }

  .back {
    display: none;
  }

  .doc {
    max-width: 720px;
    margin: 0 auto;
    padding: 28px 24px 80px;
  }

  h1 {
    margin: 0 0 6px;
    font: var(--head-weight) 28px/1.2 var(--font-head);
    letter-spacing: -0.015em;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    color: var(--ink-2);
    font-size: 14px;
    margin: 0 0 20px;
  }

  .meta span {
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  .meta span:not(:last-child)::after {
    content: '·';
    margin: 0 8px;
    color: var(--ink-3);
  }

  .matched {
    margin: 0 0 20px;
    color: var(--ink-2);
    font-size: 14px;
  }

  .fit {
    border: 1px solid var(--line);
    border-radius: calc(var(--radius) + 2px);
    background: var(--panel);
    overflow: hidden;
    margin-bottom: 24px;
  }

  .fit--pending {
    padding: 12px 14px;
    color: var(--ink-3);
  }

  .fit__head {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
  }

  .fit__label {
    font-weight: 700;
  }

  .fit__sum {
    color: var(--ink-2);
    margin: 0;
  }

  .fit__cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-top: 1px solid var(--line);
  }

  .fit__col {
    padding: 12px 14px;
  }

  .fit__col + .fit__col {
    border-left: 1px solid var(--line);
  }

  .fit__col h3 {
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .fit__col--yes h3 {
    color: var(--good);
  }

  .fit__col--no h3 {
    color: var(--warn);
  }

  .fit__col ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 4px;
    font-size: 13.5px;
  }

  .fit__col p {
    margin: 0;
    color: var(--ink-3);
    font-size: 13.5px;
  }

  .sections {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--line);
    margin-bottom: 20px;
  }

  .sec {
    border: 0;
    background: none;
    padding: 8px 10px;
    color: var(--ink-2);
    font-weight: 500;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
  }

  .sec[aria-selected='true'] {
    color: var(--ink);
    font-weight: 600;
    border-bottom-color: var(--ink);
  }

  .sec__dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    background: var(--good);
    vertical-align: 1px;
  }

  .section__bar,
  .pane__bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }

  .pane__bar p {
    margin: 0 auto 0 0;
    color: var(--ink-3);
    font-size: 13px;
  }

  .prose {
    font: var(--read-size) / 1.6 var(--font-read);
  }

  .prose h2 {
    font: 700 12px var(--font-ui);
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: var(--ink-2);
    margin: 26px 0 8px;
  }

  .prose h2:first-child {
    margin-top: 0;
  }

  .prose p {
    margin: 0 0 10px;
    white-space: pre-wrap;
  }

  .prose ul {
    margin: 0 0 10px;
    padding-left: 20px;
  }

  .prose li {
    margin-bottom: 3px;
  }

  .empty {
    margin: 0;
    color: var(--ink-3);
  }

  .editor {
    width: 100%;
    min-height: 320px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel);
    padding: 14px 16px;
    font: var(--read-size) / 1.6 var(--font-read);
    resize: vertical;
  }

  .editor--notes {
    min-height: 160px;
    font: 14px/1.5 var(--font-ui);
  }

  .letter-empty {
    border: 1px dashed var(--line-strong);
    border-radius: var(--radius);
    padding: 36px 20px;
    text-align: center;
    color: var(--ink-2);
  }

  .letter-empty p {
    margin: 0 0 12px;
  }

  .banner {
    margin-bottom: 12px;
    padding: 2px 0 2px 12px;
    border-left: 2px solid var(--accent);
  }

  .banner p {
    margin: 0 0 8px;
  }

  .banner__actions {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .danger {
    margin-top: 28px;
  }

  .pane__bar--notes {
    margin-top: 10px;
  }

  @media (max-width: 800px) {
    .back {
      display: inline-flex;
    }

    .bar {
      position: fixed;
      top: auto;
      bottom: 0;
      left: 0;
      right: 0;
      flex-wrap: wrap;
      padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px));
      border-bottom: 0;
      border-top: 1px solid var(--line);
      background: var(--panel);
    }

    .bar .btn {
      flex: 1;
      justify-content: center;
      padding: 10px 8px;
    }

    .bar kbd,
    .bar__state {
      display: none;
    }

    .doc {
      padding: 16px 16px 110px;
    }

    h1 {
      font-size: 23px;
    }

    .fit__cols {
      grid-template-columns: 1fr;
    }

    .fit__col + .fit__col {
      border-left: 0;
      border-top: 1px solid var(--line);
    }
  }
</style>
