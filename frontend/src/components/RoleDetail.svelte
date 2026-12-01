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
  import { fitFailureMessage, fitLabel, formatMatchReason, formatWhen, sourceLabel, statusLabel } from '../lib/searchPresentation';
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
  }

  let { job, writing, statusBusy, canGoBack, onback, onstatus, onchange, onremove, onqueued }: Props = $props();

  let alive = true;
  onDestroy(() => {
    alive = false;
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

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let feedback = $state<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null);

  const dirty = $derived(letterDraft !== savedLetter);
  const detailsDirty = $derived(descriptionDraft !== savedDescription || notesDraft !== savedNotes);
  const reason = $derived(formatMatchReason(job.matchReasons));
  const showLetter = $derived(
    job.status === 'saved' || job.status === 'applied' || Boolean(letterDraft.trim() || savedLetter.trim())
  );
  const showWritePrompt = $derived(
    (job.status === 'saved' || job.status === 'applied') && !writing && !(savedLetter.trim() || letterDraft.trim())
  );
  const letterState = $derived.by(() => {
    if (writing) return 'Writing…';
    if (dirty) return 'Unsaved changes';
    if (savedLetter.trim()) return 'Saved';
    return 'Not written yet';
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

  async function chooseStatus(next: JobStatus): Promise<void> {
    if (statusBusy) return;
    const statusToSave: JobStatus = job.status === next ? 'new' : next;
    letterError = null;
    try {
      await onstatus(statusToSave);
      if (!alive || statusToSave === 'passed') return;
      showFeedback('success', statusToSave === 'new' ? 'Cleared status' : `Marked as ${statusLabel(statusToSave)}`);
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

<article class="detail">
  {#if canGoBack}
    <button class="btn btn--ghost back" type="button" onclick={onback}>All roles</button>
  {/if}

  <InlineFeedback
    tone={feedback?.tone ?? 'info'}
    message={feedback?.message ?? null}
    ondismiss={() => (feedback = null)}
  />

  <header class="detail__head">
    <h1 class="detail__title">{job.title}</h1>
    {#if job.fitState === 'pending'}
      <p class="fit__pending">Checking fit…</p>
    {:else if job.fitState === 'failed'}
      <p class="fit__failed">{fitFailureMessage(job.fitFailure)}</p>
    {:else if job.fit}
      <section class="fit" class:fit--quiet={job.fit.level <= 2} aria-label="CV fit">
        <p class="fit__level">{job.fit.level}/5 · {fitLabel(job.fit.level)}</p>
        <p class="fit__summary">{job.fit.summary}</p>
        {#if job.fit.strengths.length > 0}
          <h2 class="fit__heading">Matches your CV</h2>
          <ul class="fit__list">
            {#each job.fit.strengths as item, index (index)}
              <li>{item}</li>
            {/each}
          </ul>
        {/if}
        {#if job.fit.gaps.length > 0}
          <h2 class="fit__heading">Not shown in your CV</h2>
          <ul class="fit__list">
            {#each job.fit.gaps as item, index (`gap-${index}`)}
              <li>{item}</li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
    <p class="detail__sub">
      <span>{job.company ?? 'Unknown company'}</span>
      {#if job.location}<span>{job.location}</span>{/if}
      <span>{sourceLabel(job.source)}</span>
      {#if job.appliedAt}
        <span>Applied {formatWhen(job.appliedAt, job.appliedAt)}</span>
      {/if}
      {#if job.url}
        <a class="detail__link" href={job.url} target="_blank" rel="noreferrer">View posting</a>
      {/if}
    </p>
    {#if reason}
      <p class="detail__reason">{reason}</p>
    {/if}
    <div class="detail__actions" role="group" aria-label="Role status">
      <button
        class="btn"
        class:btn--primary={job.status === 'saved'}
        class:btn--ghost={job.status !== 'saved'}
        type="button"
        aria-pressed={job.status === 'saved'}
        onclick={() => chooseStatus('saved')}
        disabled={statusBusy}
      >
        Save
      </button>
      <button
        class="btn"
        class:btn--primary={job.status === 'applied'}
        class:btn--ghost={job.status !== 'applied'}
        type="button"
        aria-pressed={job.status === 'applied'}
        onclick={() => chooseStatus('applied')}
        disabled={statusBusy}
      >
        Applied
      </button>
      <button
        class="btn"
        class:btn--primary={job.status === 'passed'}
        class:btn--ghost={job.status !== 'passed'}
        type="button"
        aria-pressed={job.status === 'passed'}
        onclick={() => chooseStatus('passed')}
        disabled={statusBusy}
      >
        Pass
      </button>
    </div>
  </header>

  <section class="detail__section description">
    <div class="section__bar">
      <h2 class="section__title">Description</h2>
      <button class="btn btn--text" type="button" onclick={() => (editingDescription = !editingDescription)}>
        {editingDescription ? 'Done' : 'Edit'}
      </button>
    </div>
    {#if editingDescription}
      <textarea
        class="detail__editor field__input"
        aria-label="Description"
        bind:value={descriptionDraft}
        placeholder="Paste the role description. Cover letters use this text."
      ></textarea>
    {:else if descriptionDraft.trim()}
      <div class="description__text">{descriptionDraft}</div>
    {:else}
      <p class="description__empty">No description yet.</p>
    {/if}
  </section>

  <section class="detail__section notes">
    <label class="field notes__field">
      <span class="field__label">Notes</span>
      <textarea
        class="detail__editor detail__editor--notes field__input"
        aria-label="Notes"
        bind:value={notesDraft}
        placeholder="Interview times, contacts, follow-ups."
      ></textarea>
    </label>
    <div class="notes__actions">
      {#if detailsDirty}
        <button
          class="btn btn--primary"
          class:btn--busy={detailsSaving}
          type="button"
          onclick={saveDetails}
          disabled={detailsSaving}
        >
          {detailsSaving ? 'Saving…' : 'Save details'}
        </button>
      {/if}
      <button class="btn btn--text" type="button" onclick={removeRole} disabled={deleting || detailsSaving}>
        {deleting ? 'Deleting…' : 'Delete role'}
      </button>
    </div>
  </section>

  {#if showLetter}
    <section class="detail__section letter">
      {#if showWritePrompt}
        <div class="letter__prompt">
          <p>Write a cover letter for this role.</p>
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
      {/if}

      <header class="letter__bar letter__bar--desktop">
        <p class="letter__state">{letterState}</p>
        <div class="letter__actions">
          {#if !showWritePrompt}
            <button
              class="btn btn--primary"
              class:btn--busy={writing}
              type="button"
              onclick={writeCoverLetter}
              disabled={writing || saving}
            >
              {writing ? 'Writing…' : savedLetter.trim() ? 'Write again' : 'Write cover letter'}
            </button>
          {/if}
          {#if dirty}
            <button class="btn btn--ghost" class:btn--busy={saving} type="button" onclick={saveCoverLetter} disabled={saving}>
              {saving ? 'Saving…' : 'Save edits'}
            </button>
          {/if}
          {#if letterDraft.trim()}
            <button class="btn btn--text" type="button" onclick={copyCoverLetter} disabled={!letterDraft}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          {/if}
        </div>
      </header>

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

      {#if writing}
        <p class="letter__empty">Writing a cover letter from your resume…</p>
      {:else if !savedLetter.trim() && !letterDraft.trim() && !showWritePrompt}
        <p class="letter__empty">No cover letter yet.</p>
      {/if}
      <textarea class="letter__input field__input" aria-label="Cover letter" bind:value={letterDraft}></textarea>
    </section>

    <div class="detail__dock" aria-label="Cover letter actions">
      <button
        class="btn btn--primary"
        class:btn--busy={writing}
        type="button"
        onclick={writeCoverLetter}
        disabled={writing || saving}
      >
        {writing ? 'Writing…' : 'Write'}
      </button>
      <button class="btn btn--ghost" class:btn--busy={saving} type="button" onclick={saveCoverLetter} disabled={!dirty || saving}>
        Save
      </button>
      <button class="btn btn--text" type="button" onclick={copyCoverLetter} disabled={!letterDraft}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  {/if}
</article>

<style>
  .detail {
    max-width: 680px;
    margin: 0 auto;
    padding: 28px 32px 72px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .back {
    display: none;
    width: 100%;
    margin-bottom: 4px;
    justify-content: center;
  }

  .detail__head {
    margin: 0;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--separator);
  }

  .detail__title {
    margin: 0;
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }

  .fit {
    margin-top: 12px;
  }

  .fit__level {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    line-height: 1.4;
    color: var(--ink);
  }

  .fit__summary {
    margin: 4px 0 0;
    font-size: 15px;
    line-height: 1.45;
    color: var(--ink);
  }

  .fit--quiet .fit__level,
  .fit--quiet .fit__summary {
    font-weight: 400;
    font-size: 14px;
    color: var(--ink-muted);
  }

  .fit__heading {
    margin: 12px 0 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-muted);
  }

  .fit__list {
    margin: 0;
    padding-left: 18px;
    font-size: 14px;
    line-height: 1.45;
  }

  .fit__pending,
  .fit__failed {
    margin: 10px 0 0;
    font-size: 14px;
    color: var(--ink-muted);
  }

  .detail__sub {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    margin: 8px 0 0;
    color: var(--ink-muted);
    font-size: 14px;
  }

  .detail__reason {
    margin: 8px 0 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--ink);
    line-height: 1.4;
  }

  .detail__link {
    color: var(--ink);
    text-underline-offset: 2px;
  }

  .detail__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 14px;
  }

  .detail__section {
    padding: 16px 0;
    border-bottom: 1px solid var(--separator);
  }

  .detail__section.letter {
    border-bottom: none;
    padding-bottom: 0;
  }

  .section__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .section__title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .description__text {
    margin: 10px 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 15px;
    line-height: 1.55;
    color: var(--ink);
  }

  .description__empty {
    margin: 10px 0 0;
    color: var(--ink-faint);
    font-size: 14px;
  }

  .detail__editor {
    display: block;
    width: 100%;
    min-height: 140px;
    margin-top: 10px;
    resize: vertical;
    line-height: 1.55;
    font-size: 15px;
    background: var(--surface-raised);
  }

  .detail__editor--notes {
    min-height: 88px;
  }

  .notes__field {
    margin-bottom: 8px;
  }

  .notes__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .letter__prompt {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 14px;
  }

  .letter__prompt p {
    margin: 0;
    font-size: 15px;
    font-weight: 500;
  }

  .letter__empty {
    margin: 10px 0 0;
    color: var(--ink-faint);
    font-size: 14px;
  }

  .letter__bar {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    align-items: center;
  }

  .letter__state {
    margin: 0;
    color: var(--ink-muted);
    font-size: 13px;
  }

  .letter__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 4px;
  }

  .letter__input {
    display: block;
    width: 100%;
    min-height: 280px;
    margin-top: 14px;
    resize: vertical;
    line-height: 1.65;
    font-size: 15px;
    background: var(--surface-raised);
  }

  .banner {
    margin-top: 16px;
    padding: 2px 0 2px 12px;
    border-left: 2px solid var(--accent);
  }

  .banner p {
    margin: 0 0 8px;
    font-size: 14px;
  }

  .banner__actions {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .form-error {
    margin-top: 12px;
  }

  @media (max-width: 800px) {
    .back {
      display: flex;
    }

    .letter__bar--desktop {
      display: none;
    }

    .detail {
      padding: 16px 16px 88px;
    }

    .detail__title {
      font-size: 24px;
    }

    .detail__actions .btn {
      flex: 1;
      min-height: 44px;
    }

    .letter__bar {
      flex-direction: column;
    }
  }
</style>
