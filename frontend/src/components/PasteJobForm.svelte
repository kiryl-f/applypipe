<script lang="ts">
  import { createJob, type Job } from '../lib/api';

  interface Props {
    oncreated: (job: Job) => void;
    oncancel: () => void;
  }

  let { oncreated, oncancel }: Props = $props();

  let title = $state('');
  let url = $state('');
  let company = $state('');
  let location = $state('');
  let description = $state('');
  let submitting = $state(false);
  let error = $state<string | null>(null);

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const nextTitle = title.trim();
    const nextUrl = url.trim();
    const nextDescription = description.trim();
    if (!nextTitle || !nextUrl || !nextDescription) {
      error = 'Title, URL, and description are required.';
      return;
    }

    submitting = true;
    error = null;
    try {
      const job = await createJob({
        title: nextTitle,
        url: nextUrl,
        company: company.trim() || undefined,
        location: location.trim() || undefined,
        description: nextDescription,
      });
      oncreated(job);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save job';
    } finally {
      submitting = false;
    }
  }
</script>

<form class="add" onsubmit={handleSubmit}>
  <h1 class="add__title">Paste a posting</h1>
  <p class="add__subtitle">
    Save a role you already have open, including one from LinkedIn or Indeed. It shows up immediately, and the cover letter is optional.
  </p>

  <label class="field">
    <span class="field__label" id="job-title-label">Title</span>
    <input id="job-title" class="field__input" type="text" bind:value={title} disabled={submitting} aria-labelledby="job-title-label" />
  </label>

  <label class="field">
    <span class="field__label">URL</span>
    <input class="field__input" type="url" inputmode="url" bind:value={url} disabled={submitting} />
  </label>

  <div class="add__row">
    <label class="field">
      <span class="field__label">Company</span>
      <input class="field__input" type="text" bind:value={company} disabled={submitting} />
    </label>
    <label class="field">
      <span class="field__label">Location</span>
      <input class="field__input" type="text" bind:value={location} disabled={submitting} />
    </label>
  </div>

  <label class="field">
    <span class="field__label">Description</span>
    <textarea class="field__input add__description" bind:value={description} disabled={submitting}></textarea>
  </label>

  {#if error}
    <p class="add__error" role="alert">{error}</p>
  {/if}

  <div class="add__actions">
    <button class="btn btn--primary" type="submit" disabled={submitting}>
      {submitting ? 'Saving…' : 'Save role'}
    </button>
    <button class="btn btn--ghost" type="button" onclick={oncancel} disabled={submitting}>Cancel</button>
  </div>
</form>

<style>
  .add {
    max-width: 760px;
    margin: 0 auto;
    padding: 36px 28px 72px;
  }

  .add__title {
    margin: 0 0 8px;
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.2;
  }

  .add__subtitle {
    margin: 0 0 22px;
    color: var(--ink-muted);
    font-size: 15px;
  }

  .add__row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 14px;
  }

  .field__label {
    font-size: 13px;
    font-weight: 600;
  }

  .field__input {
    font: inherit;
    font-size: 14px;
    padding: 8px 10px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
  }

  .field__input:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .add__description {
    min-height: 180px;
    resize: vertical;
    line-height: 1.5;
  }

  .add__error {
    margin: 0 0 14px;
    padding: 8px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    border-radius: 8px;
    font-size: 13px;
  }

  .add__actions {
    display: flex;
    gap: 8px;
  }

  @media (max-width: 800px) {
    .add {
      padding: 24px 16px 48px;
    }

    .add__row {
      grid-template-columns: 1fr;
    }
  }
</style>
