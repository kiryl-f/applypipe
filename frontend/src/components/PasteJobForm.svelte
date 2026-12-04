<script lang="ts">
  import { createJob, type Job } from '../lib/api';

  interface Props {
    oncreated: (job: Job) => void;
    oncancel: () => void;
    ondirty?: (dirty: boolean) => void;
    embedded?: boolean;
  }

  let { oncreated, oncancel, ondirty, embedded = false }: Props = $props();

  let title = $state('');
  let url = $state('');
  let company = $state('');
  let location = $state('');
  let description = $state('');
  let submitting = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    const dirty =
      title.trim() !== '' ||
      url.trim() !== '' ||
      company.trim() !== '' ||
      location.trim() !== '' ||
      description.trim() !== '';
    ondirty?.(dirty);
  });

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

<div class="add-wrap" class:add-wrap--embedded={embedded}>
  {#if !embedded}
    <h1 class="page-title">Add a role</h1>
    <p class="page-lead">Paste a posting you already found. It shows up in Jobs immediately.</p>
  {/if}

  <form class="form-group add" onsubmit={handleSubmit}>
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
      <p class="form-error" role="alert">{error}</p>
    {/if}

    <div class="add__actions" class:add__actions--row={embedded}>
      <button
        class="btn btn--primary"
        class:btn--hero={!embedded}
        class:btn--busy={submitting}
        type="submit"
        disabled={submitting}
      >
        {submitting ? 'Saving…' : 'Save role'}
      </button>
      <button class="btn btn--text add__cancel" type="button" onclick={oncancel} disabled={submitting}>Cancel</button>
    </div>
  </form>
</div>

<style>
  .add-wrap {
    max-width: 640px;
    margin: 0 auto;
    padding: var(--page-gutter) var(--page-gutter) 48px;
  }

  .add.form-group {
    padding-bottom: 16px;
  }

  .add__row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .add__row .field {
    min-width: 0;
  }

  .add__description {
    min-height: 180px;
    resize: vertical;
    line-height: 1.5;
    background: var(--panel);
  }

  .add__actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 8px;
  }

  .add__actions--row {
    flex-direction: row;
    justify-content: flex-end;
  }

  .add-wrap--embedded {
    max-width: none;
    margin: 0;
    padding: 0;
  }

  .add__cancel {
    align-self: center;
  }

  @media (max-width: 800px) {
    .add-wrap {
      padding: 16px 16px 48px;
    }

    .add__row {
      grid-template-columns: 1fr;
    }
  }
</style>