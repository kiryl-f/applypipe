<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchJobs, type Job } from '../lib/api';

  let jobs = $state<Job[]>([]);
  let loading = $state(true);
  let error = $state<string | null>(null);

  let query = $state('');
  let company = $state('ALL');
  let selectedId = $state<number | null>(null);

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  onMount(() => {
    void loadJobs();
    return () => {
      if (copyTimer) clearTimeout(copyTimer);
    };
  });

  async function loadJobs(): Promise<void> {
    loading = true;
    error = null;
    try {
      jobs = await fetchJobs();
      if (selectedId === null && jobs.length > 0) {
        selectedId = jobs[0].id;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load jobs';
    } finally {
      loading = false;
    }
  }

  const companies = $derived.by(() => {
    const seen = new Set<string>();
    for (const job of jobs) {
      if (job.company) seen.add(job.company);
    }
    return [...seen].sort((a, b) => a.localeCompare(b));
  });

  const filtered = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (company !== 'ALL' && job.company !== company) return false;
      if (!needle) return true;
      return (
        job.title.toLowerCase().includes(needle) ||
        (job.company ?? '').toLowerCase().includes(needle)
      );
    });
  });

  const selected = $derived.by(() => {
    if (selectedId === null) return null;
    return jobs.find((job) => job.id === selectedId) ?? null;
  });

  function hasCoverLetter(job: Job | null): boolean {
    return !!job?.coverLetter && job.coverLetter.trim().length > 0;
  }

  function selectJob(id: number): void {
    selectedId = id;
    copied = false;
  }

  async function copyCoverLetter(): Promise<void> {
    const letter = selected?.coverLetter;
    if (!letter) return;
    const ok = await writeClipboard(letter);
    if (!ok) return;
    copied = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = false;
    }, 2000);
  }

  // navigator.clipboard only exists in secure contexts (HTTPS/localhost).
  // On a Raspberry Pi served over plain HTTP, fall back to execCommand.
  async function writeClipboard(text: string): Promise<boolean> {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // fall through to the legacy path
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

  function formatDate(iso: string): string {
    if (!iso) return '';
    // SQLite CURRENT_TIMESTAMP is UTC "YYYY-MM-DD HH:MM:SS" with no timezone
    // marker; browsers would otherwise parse it as local time.
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)
      ? `${iso.replace(' ', 'T')}Z`
      : iso;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
</script>

<div class="workspace">
  <aside class="rail">
    <div class="rail__filters">
      <input
        class="search"
        type="search"
        placeholder="Search title or company"
        aria-label="Search jobs"
        bind:value={query}
      />

      <div class="company-filter">
        <button
          class="chip"
          class:active={company === 'ALL'}
          type="button"
          onclick={() => (company = 'ALL')}>All</button
        >
        {#each companies as name (name)}
          <button
            class="chip"
            class:active={company === name}
            type="button"
            onclick={() => (company = name)}>{name}</button
          >
        {/each}
      </div>

      <p class="rail__count">
        {filtered.length} of {jobs.length}
      </p>
    </div>

    <div class="rail__list">
      {#if loading}
        <p class="rail__hint">Loading jobs…</p>
      {:else if error}
        <p class="rail__hint rail__hint--error" role="alert">{error}</p>
      {:else if filtered.length === 0}
        <p class="rail__hint">No jobs match your filters.</p>
      {:else}
        <ul class="joblist">
          {#each filtered as job (job.id)}
            <li>
              <button
                class="jobitem"
                class:active={job.id === selectedId}
                type="button"
                onclick={() => selectJob(job.id)}
              >
                <span class="jobitem__title">{job.title}</span>
                <span class="jobitem__meta">
                  <span class="jobitem__company">{job.company ?? 'Unknown'}</span>
                  <span class="jobitem__date">{formatDate(job.createdAt)}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </aside>

  <main class="reader">
    {#if selected}
      <article class="detail">
        <header class="detail__head">
          <h1 class="detail__title">{selected.title}</h1>
          <div class="detail__sub">
            <span class="detail__company">{selected.company ?? 'Unknown'}</span>
            {#if selected.url}
              <a class="detail__link" href={selected.url} target="_blank" rel="noreferrer">
                View posting ↗
              </a>
            {/if}
          </div>
        </header>

        {#if hasCoverLetter(selected)}
          <div class="detail__actions">
            <button class="btn btn--primary" type="button" onclick={copyCoverLetter}>
              {copied ? 'Copied' : 'Copy cover letter'}
            </button>
          </div>

          <section class="letter">
            <p class="letter__text">{selected.coverLetter}</p>
          </section>
        {:else}
          <section class="letter">
            <p class="letter__empty">
              No cover letter has been generated for this role yet.
            </p>
          </section>
        {/if}
      </article>
    {:else}
      <div class="reader__empty">
        <p>Select a job to read its cover letter.</p>
      </div>
    {/if}
  </main>
</div>

<style>
  .workspace {
    display: grid;
    grid-template-columns: 320px 1fr;
    min-height: 0;
    overflow: hidden;
  }

  .rail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
  }

  .rail__filters {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border-bottom: 1px solid var(--border);
  }

  .search {
    font: inherit;
    font-size: 14px;
    padding: 8px 10px;
    width: 100%;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
  }

  .search:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .company-filter {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    font: inherit;
    font-size: 12px;
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink-muted);
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }

  .chip:hover {
    border-color: var(--accent);
    color: var(--ink);
  }

  .chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent-hover);
    font-weight: 500;
  }

  .rail__count {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-faint);
  }

  .rail__list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .rail__hint {
    margin: 0;
    padding: 16px;
    color: var(--ink-faint);
    font-size: 13px;
  }

  .rail__hint--error {
    color: var(--danger);
  }

  .joblist {
    list-style: none;
    margin: 0;
    padding: 6px;
  }

  .jobitem {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 100%;
    text-align: left;
    font: inherit;
    padding: 9px 11px;
    border: 1px solid transparent;
    border-left: 3px solid transparent;
    border-radius: 6px;
    background: transparent;
    cursor: pointer;
    transition: background-color 0.12s ease;
  }

  .jobitem:hover {
    background: var(--surface-sunken);
  }

  .jobitem.active {
    background: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .jobitem__title {
    font-size: 14px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--ink);
  }

  .jobitem__meta {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-faint);
  }

  .jobitem__company {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jobitem__date {
    white-space: nowrap;
  }

  .reader {
    min-height: 0;
    overflow-y: auto;
    background: var(--paper);
  }

  .reader__empty {
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ink-faint);
    font-size: 14px;
  }

  .detail {
    max-width: 720px;
    margin: 0 auto;
    padding: 32px 28px 64px;
  }

  .detail__title {
    margin: 0 0 6px;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.3;
  }

  .detail__sub {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 14px;
    font-size: 14px;
    color: var(--ink-muted);
  }

  .detail__link {
    color: var(--accent);
    font-weight: 500;
    text-decoration: none;
  }

  .detail__link:hover {
    text-decoration: underline;
  }

  .detail__actions {
    margin: 20px 0;
  }

  .letter {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 24px 26px;
  }

  .letter__text {
    margin: 0;
    white-space: pre-wrap;
    font-size: 15px;
    line-height: 1.7;
    color: var(--ink);
  }

  .letter__empty {
    margin: 0;
    font-size: 14px;
    font-style: italic;
    color: var(--ink-faint);
  }
</style>