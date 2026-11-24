<script lang="ts">
  import { enqueueJob } from '../lib/api';

  interface Props {
    onqueued: (queueId: number) => void;
    oncancel: () => void;
  }

  let { onqueued, oncancel }: Props = $props();

  let title = $state('');
  let url = $state('');
  let company = $state('');
  let description = $state('');
  let submitting = $state(false);
  let error = $state<string | null>(null);

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const nextTitle = title.trim();
    const nextUrl = url.trim();
    if (!nextTitle || !nextUrl) {
      error = 'Title and URL are required.';
      return;
    }

    submitting = true;
    error = null;
    try {
      const queueId = await enqueueJob({
        title: nextTitle,
        url: nextUrl,
        company: company.trim() || undefined,
        description: description.trim() || undefined,
      });
      title = '';
      url = '';
      company = '';
      description = '';
      error = null;
      onqueued(queueId);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to queue job';
    } finally {
      submitting = false;
    }
  }
</script>

<form class="add" onsubmit={handleSubmit}>
  <h1 class="add__title">Add a job</h1>
  <p class="add__subtitle">
    It joins the queue now and appears in the list after a cover letter is written.
  </p>

  <div class="field">
    <label class="field__label" for="job-title">Title</label>
    <input
      id="job-title"
      class="field__input"
      type="text"
      bind:value={title}
      disabled={submitting}
    />
  </div>

  <div class="field">
    <label class="field__label" for="job-url">URL</label>
    <input
      id="job-url"
      class="field__input"
      type="text"
      inputmode="url"
      bind:value={url}
      disabled={submitting}
    />
  </div>

  <div class="field">
    <label class="field__label" for="job-company">Company</label>
    <input
      id="job-company"
      class="field__input"
      type="text"
      bind:value={company}
      disabled={submitting}
    />
  </div>

  <div class="field">
    <label class="field__label" for="job-description">Description</label>
    <textarea
      id="job-description"
      class="field__input add__description"
      bind:value={description}
      disabled={submitting}
    ></textarea>
  </div>

  {#if error}
    <p class="add__error" role="alert">{error}</p>
  {/if}

  <div class="add__actions">
    <button class="btn btn--primary" type="submit" disabled={submitting}>
      {submitting ? 'Queuing…' : 'Queue job'}
    </button>
    <button class="btn btn--ghost" type="button" onclick={oncancel} disabled={submitting}>
      Cancel
    </button>
  </div>
</form>

<style>
  .add {
    max-width: 720px;
    margin: 0 auto;
    padding: 32px 28px 64px;
  }

  .add__title {
    margin: 0 0 6px;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.3;
  }

  .add__subtitle {
    margin: 0 0 20px;
    color: var(--ink-muted);
    font-size: 14px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 14px;
  }

  .field__label {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink);
  }

  .field__input {
    font: inherit;
    font-size: 14px;
    padding: 8px 10px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
  }

  .field__input:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .add__description {
    min-height: 140px;
    resize: vertical;
    line-height: 1.5;
  }

  .add__error {
    margin: 0 0 14px;
    padding: 8px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    border-radius: 6px;
    font-size: 13px;
  }

  .add__actions {
    display: flex;
    gap: 8px;
  }
</style>
