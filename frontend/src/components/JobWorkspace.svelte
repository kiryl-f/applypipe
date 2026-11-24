<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchJobs,
    fetchQueueSummary,
    requestCoverLetter,
    updateCoverLetter,
    updateJobStatus,
    type Job,
    type JobFacets,
    type JobList,
    type JobQuery,
    type JobStatus,
    type QueueSummary,
  } from '../lib/api';
  import PasteJobForm from './PasteJobForm.svelte';
  import QueueStrip from './QueueStrip.svelte';
  import SearchPanel from './SearchPanel.svelte';

  const POLL_MS = 4000;

  let jobs = $state<Job[]>([]);
  let facets = $state<JobFacets>({ companies: [], locations: [], sources: [] });
  let matched = $state(0);
  let total = $state(0);
  let truncated = $state(false);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let initialLoaded = false;
  let listRequest = 0;

  let query = $state('');
  let company = $state('ALL');
  let location = $state('ALL');
  let source = $state('ALL');
  let status = $state('active');
  let hasLetter = $state('any');
  let postedWithin = $state('any');
  let queryTimer: ReturnType<typeof setTimeout> | null = null;

  let selectedId = $state<number | null>(null);
  let adding = $state(false);
  let searchOpen = $state(false);

  let queueSummary = $state<QueueSummary | null>(null);
  let queueError = $state<string | null>(null);
  let queueNotice = $state<string | null>(null);
  let activeCount = 0;
  let trackEnqueue = false;
  let seenSearchAt: string | null = null;
  let queueRequest = 0;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;

  let draftJobId = $state<number | null>(null);
  let letterDraft = $state('');
  let savedLetter = $state('');
  let pendingGenerated = $state<string | null>(null);
  let ignoredServerLetter: string | null = null;
  let saving = $state(false);
  let statusSaving = $state(false);
  let letterError = $state<string | null>(null);

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const dirty = $derived(letterDraft !== savedLetter);
  const selected = $derived(jobs.find((job) => job.id === selectedId) ?? null);
  const writingIds = $derived(
    new Set(
      (queueSummary?.tasks ?? [])
        .filter((task) => task.type === 'cover_letter' && task.jobId !== null)
        .map((task) => task.jobId as number)
    )
  );
  const writing = $derived(selected !== null && writingIds.has(selected.id));
  const showReader = $derived(
    adding || searchOpen || selectedId !== null || (total === 0 && !loading && !error)
  );
  const canGoBack = $derived(total > 0 && (adding || searchOpen || selectedId !== null));
  const filtersActive = $derived(
    query.trim() !== '' ||
      company !== 'ALL' ||
      location !== 'ALL' ||
      source !== 'ALL' ||
      status !== 'active' ||
      hasLetter !== 'any' ||
      postedWithin !== 'any'
  );
  const companyOptions = $derived.by(() => {
    const names = new Set(facets.companies);
    if (company !== 'ALL') names.add(company);
    return [...names].sort((a, b) => a.localeCompare(b));
  });
  const letterState = $derived.by(() => {
    if (writing) return 'Writing…';
    if (dirty) return 'Unsaved changes';
    if (savedLetter.trim()) return 'Saved';
    return 'Not written yet';
  });

  onMount(() => {
    void loadJobs();
    void refreshQueue();
    return () => {
      stopPolling();
      if (queryTimer) clearTimeout(queryTimer);
      if (copyTimer) clearTimeout(copyTimer);
    };
  });

  function preferWideLayout(): boolean {
    return window.matchMedia('(min-width: 801px)').matches;
  }

  function currentQuery(): JobQuery {
    const params: JobQuery = {};
    const needle = query.trim();
    if (needle) params.q = needle;
    if (company !== 'ALL') params.company = company;
    if (location !== 'ALL') params.location = location;
    if (source !== 'ALL') params.source = source;
    if (status !== 'all') params.status = status;
    if (hasLetter !== 'any') params.hasLetter = hasLetter;
    if (postedWithin !== 'any') params.postedWithinDays = Number(postedWithin);
    return params;
  }

  function stopPolling(): void {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function schedulePoll(): void {
    stopPolling();
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void refreshQueue();
    }, POLL_MS);
  }

  async function refreshQueue(): Promise<void> {
    const request = ++queueRequest;
    try {
      const summary = await fetchQueueSummary();
      if (request !== queueRequest) return;

      const nextActive = summary.pending + summary.retrying + summary.processing;
      const previousActive = activeCount;
      const tracking = trackEnqueue;
      const nextSearchAt = summary.lastSearch?.createdAt || null;
      const searchFinished = Boolean(seenSearchAt && nextSearchAt && seenSearchAt !== nextSearchAt);
      if (nextSearchAt) seenSearchAt = nextSearchAt;

      queueSummary = summary;
      queueError = null;
      activeCount = nextActive;
      if (nextActive === 0) trackEnqueue = false;

      if ((previousActive > 0 && nextActive < previousActive) || (tracking && nextActive === 0) || searchFinished) {
        if (nextActive === 0) queueNotice = null;
        await loadJobs({ silent: true });
      }

      if (request !== queueRequest) return;
      if (nextActive > 0) schedulePoll();
      else stopPolling();
    } catch (err) {
      if (request !== queueRequest) return;
      queueError = err instanceof Error ? err.message : 'Failed to load queue';
      if (activeCount > 0 || trackEnqueue) schedulePoll();
    }
  }

  async function loadJobs(options?: { silent?: boolean; selectId?: number }): Promise<void> {
    const silent = options?.silent === true && initialLoaded;
    const request = ++listRequest;
    if (!silent) {
      loading = true;
      error = null;
    }
    try {
      const list = await fetchJobs(currentQuery());
      if (request !== listRequest) return;
      applyJobList(list, options?.selectId);
      error = null;
      initialLoaded = true;
    } catch (err) {
      if (request !== listRequest) return;
      error = err instanceof Error ? err.message : 'Failed to load jobs';
    } finally {
      if (request === listRequest && !silent) loading = false;
    }
  }

  function applyJobList(list: JobList, selectId?: number): void {
    jobs = list.jobs;
    facets = list.facets;
    matched = list.matched;
    total = list.total;
    truncated = list.truncated;

    const hasSelect = selectId !== undefined && list.jobs.some((job) => job.id === selectId);
    if (hasSelect) {
      selectedId = selectId ?? null;
    } else if (selectedId !== null && !list.jobs.some((job) => job.id === selectedId)) {
      selectedId = preferWideLayout() ? (list.jobs[0]?.id ?? null) : null;
    } else if (selectedId === null && list.jobs.length > 0 && preferWideLayout() && !adding && !searchOpen) {
      selectedId = list.jobs[0].id;
    }

    const current = list.jobs.find((job) => job.id === selectedId) ?? null;
    adoptLetter(current, hasSelect);
    if (selectId !== undefined && !hasSelect) {
      queueNotice = 'Saved. It is hidden by the current filters.';
    }
  }

  function adoptLetter(job: Job | null, force: boolean): void {
    const nextSaved = job?.coverLetter ?? '';
    if (!job || force || job.id !== draftJobId) {
      draftJobId = job?.id ?? null;
      letterDraft = nextSaved;
      savedLetter = nextSaved;
      pendingGenerated = null;
      ignoredServerLetter = null;
      copied = false;
      letterError = null;
      return;
    }
    if (
      letterDraft !== savedLetter &&
      nextSaved !== savedLetter &&
      nextSaved.trim().length > 0 &&
      nextSaved !== ignoredServerLetter
    ) {
      pendingGenerated = nextSaved;
      return;
    }
    if (letterDraft === savedLetter) letterDraft = nextSaved;
    savedLetter = nextSaved;
    if (letterDraft === savedLetter) pendingGenerated = null;
  }

  function jobMatches(job: Job): boolean {
    if (status === 'active' && job.status === 'passed') return false;
    if (status !== 'active' && status !== 'all' && job.status !== status) return false;
    const has = Boolean((job.coverLetter ?? '').trim());
    if (hasLetter === 'yes' && !has) return false;
    if (hasLetter === 'no' && has) return false;
    return true;
  }

  function mergeJob(updated: Job): void {
    if (!jobMatches(updated)) {
      const removingSelected = selectedId === updated.id;
      jobs = jobs.filter((job) => job.id !== updated.id);
      matched = Math.max(0, matched - 1);
      if (removingSelected) {
        selectedId = jobs[0]?.id ?? null;
        adoptLetter(jobs.find((job) => job.id === selectedId) ?? null, true);
      }
      return;
    }
    jobs = jobs.map((job) => (job.id === updated.id ? updated : job));
  }

  function selectJob(id: number): void {
    adding = false;
    searchOpen = false;
    queueNotice = null;
    selectedId = id;
    adoptLetter(jobs.find((job) => job.id === id) ?? null, true);
  }

  function openSearch(): void {
    searchOpen = true;
    adding = false;
    queueNotice = null;
  }

  function closeSearch(): void {
    searchOpen = false;
  }

  function openPaste(): void {
    adding = true;
    searchOpen = false;
    queueNotice = null;
  }

  function closePaste(): void {
    adding = false;
  }

  function backToList(): void {
    adding = false;
    searchOpen = false;
    selectedId = null;
  }

  function handleSearchStarted(): void {
    searchOpen = false;
    adding = false;
    trackEnqueue = true;
    queueNotice = 'Searching. Matching roles will show up in the list.';
    void refreshQueue();
  }

  async function handleCreated(job: Job): Promise<void> {
    adding = false;
    queueNotice = null;
    await loadJobs({ silent: true, selectId: job.id });
  }

  function onQueryInput(): void {
    if (queryTimer) clearTimeout(queryTimer);
    queryTimer = setTimeout(() => {
      queryTimer = null;
      void loadJobs({ silent: true });
    }, 250);
  }

  function clearFilters(): void {
    query = '';
    company = 'ALL';
    location = 'ALL';
    source = 'ALL';
    status = 'active';
    hasLetter = 'any';
    postedWithin = 'any';
    void loadJobs({ silent: true });
  }

  async function setStatus(next: JobStatus): Promise<void> {
    if (!selected || statusSaving) return;
    const statusToSave: JobStatus = selected.status === next ? 'new' : next;
    statusSaving = true;
    letterError = null;
    try {
      const updated = await updateJobStatus(selected.id, statusToSave);
      mergeJob(updated);
    } catch (err) {
      letterError = err instanceof Error ? err.message : 'Failed to update status';
    } finally {
      statusSaving = false;
    }
  }

  async function saveCoverLetter(): Promise<void> {
    if (!selected || !dirty || saving) return;
    const id = selected.id;
    saving = true;
    letterError = null;
    try {
      const text = await updateCoverLetter(id, letterDraft);
      savedLetter = text;
      letterDraft = text;
      pendingGenerated = null;
      const current = jobs.find((job) => job.id === id);
      if (current) mergeJob({ ...current, coverLetter: text });
    } catch (err) {
      letterError = err instanceof Error ? err.message : 'Failed to save cover letter';
    } finally {
      saving = false;
    }
  }

  async function writeCoverLetter(): Promise<void> {
    if (!selected || writing) return;
    const hasText = Boolean(savedLetter.trim() || letterDraft.trim());
    if (hasText) {
      const message = dirty
        ? 'You have unsaved edits. Write a new cover letter anyway? Your edits stay until you choose the new letter.'
        : 'Replace the current cover letter with a new one?';
      if (!window.confirm(message)) return;
    }
    letterError = null;
    try {
      await requestCoverLetter(selected.id);
      ignoredServerLetter = null;
      trackEnqueue = true;
      queueNotice = 'Writing the cover letter…';
      void refreshQueue();
    } catch (err) {
      letterError = err instanceof Error ? err.message : 'Failed to write cover letter';
    }
  }

  function useGenerated(): void {
    if (pendingGenerated === null || !selected) return;
    const text = pendingGenerated;
    letterDraft = text;
    savedLetter = text;
    pendingGenerated = null;
    ignoredServerLetter = null;
    jobs = jobs.map((job) => (job.id === selected.id ? { ...job, coverLetter: text } : job));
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

  function formatWhen(iso: string | null, createdAt: string): string {
    const raw = iso || createdAt;
    if (!raw) return '';
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return raw;
    const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
    if (days < 1) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days < 14) return `${days}d ago`;
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function sourceLabel(value: string | null): string {
    switch (value) {
      case 'greenhouse':
        return 'Greenhouse';
      case 'lever':
        return 'Lever';
      case 'ashby':
        return 'Ashby';
      case 'adzuna':
        return 'Adzuna';
      case 'manual':
        return 'Pasted';
      default:
        return value || 'Added';
    }
  }

  function statusLabel(value: JobStatus): string {
    if (value === 'saved') return 'Saved';
    if (value === 'applied') return 'Applied';
    if (value === 'passed') return 'Passed';
    return 'New';
  }
</script>

<div class="workspace" class:show-reader={showReader}>
  <QueueStrip summary={queueSummary} notice={queueNotice} error={queueError} />

  <aside class="rail">
    <div class="rail__filters">
      <div class="rail__actions">
        <button class="btn btn--primary" type="button" aria-pressed={searchOpen} onclick={openSearch}>Find jobs</button>
        <button class="btn btn--ghost" type="button" aria-pressed={adding} onclick={openPaste}>Paste</button>
      </div>

      <input
        class="search"
        type="search"
        placeholder="Search title, company, or location"
        aria-label="Search roles"
        bind:value={query}
        oninput={onQueryInput}
      />

      <div class="filter-grid">
        <label class="filter">
          <span>Status</span>
          <select bind:value={status} onchange={() => loadJobs({ silent: true })}>
            <option value="active">Active</option>
            <option value="new">New</option>
            <option value="saved">Saved</option>
            <option value="applied">Applied</option>
            <option value="passed">Passed</option>
            <option value="all">All</option>
          </select>
        </label>
        <label class="filter">
          <span>Letter</span>
          <select bind:value={hasLetter} onchange={() => loadJobs({ silent: true })}>
            <option value="any">Any</option>
            <option value="yes">Has letter</option>
            <option value="no">Needs letter</option>
          </select>
        </label>
        <label class="filter">
          <span>Posted</span>
          <select bind:value={postedWithin} onchange={() => loadJobs({ silent: true })}>
            <option value="any">Any time</option>
            <option value="7">Past week</option>
            <option value="30">Past month</option>
            <option value="90">Past 90 days</option>
          </select>
        </label>
      </div>

      <label class="filter">
        <span>Location</span>
        <select bind:value={location} onchange={() => loadJobs({ silent: true })}>
          <option value="ALL">All locations</option>
          {#each facets.locations as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
      </label>

      <label class="filter">
        <span>Source</span>
        <select bind:value={source} onchange={() => loadJobs({ silent: true })}>
          <option value="ALL">All sources</option>
          {#each facets.sources as name (name)}
            <option value={name}>{sourceLabel(name)}</option>
          {/each}
        </select>
      </label>

      {#if companyOptions.length > 0}
        <div class="company-filter">
          <button class="chip" class:active={company === 'ALL'} type="button" onclick={() => { company = 'ALL'; void loadJobs({ silent: true }); }}>All</button>
          {#each companyOptions as name (name)}
            <button class="chip" class:active={company === name} type="button" onclick={() => { company = name; void loadJobs({ silent: true }); }}>{name}</button>
          {/each}
        </div>
      {/if}

      <p class="rail__count">
        {matched} of {total}
        {#if filtersActive}
          <button class="text-button" type="button" onclick={clearFilters}>Clear</button>
        {/if}
      </p>
      {#if truncated}
        <p class="rail__hint rail__hint--inline">Showing the latest {jobs.length} matches.</p>
      {/if}
    </div>

    <div class="rail__list">
      {#if loading}
        <p class="rail__hint">Loading roles…</p>
      {:else if error}
        <p class="rail__hint rail__hint--error" role="alert">{error}</p>
      {:else if jobs.length === 0}
        <p class="rail__hint">
          {total === 0 ? 'Set your search, then find roles.' : 'No roles match these filters.'}
        </p>
      {:else}
        <ul class="joblist">
          {#each jobs as job (job.id)}
            <li>
              <button class="jobitem" class:active={job.id === selectedId && !adding && !searchOpen} type="button" onclick={() => selectJob(job.id)}>
                <span class="jobitem__top">
                  <span class="jobitem__title">{job.title}</span>
                  <span class="pill pill--{job.status}">{writingIds.has(job.id) ? 'Writing' : statusLabel(job.status)}</span>
                </span>
                <span class="jobitem__company">{job.company ?? 'Unknown'}</span>
                <span class="jobitem__meta">
                  <span>{job.location || 'Location unknown'}</span>
                  <span>{formatWhen(job.postedAt, job.createdAt)} · {sourceLabel(job.source)}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </aside>

  <main class="reader">
    {#if adding}
      <PasteJobForm oncreated={handleCreated} oncancel={closePaste} />
    {:else if searchOpen || (total === 0 && !loading && !error)}
      <SearchPanel onsearching={handleSearchStarted} onclose={total > 0 ? closeSearch : undefined} />
    {:else if loading && !selected}
      <div class="reader__empty"><p>Loading roles…</p></div>
    {:else if selected}
      <article class="detail">
        {#if canGoBack}
          <button class="back" type="button" onclick={backToList}>All roles</button>
        {/if}
        <header class="detail__head">
          <h1 class="detail__title">{selected.title}</h1>
          <div class="detail__sub">
            <span>{selected.company ?? 'Unknown'}</span>
            {#if selected.location}<span>{selected.location}</span>{/if}
            <span class="pill pill--{selected.status}">{statusLabel(selected.status)}</span>
            <span>{sourceLabel(selected.source)}</span>
            {#if selected.url}
              <a class="detail__link" href={selected.url} target="_blank" rel="noreferrer">View posting</a>
            {/if}
          </div>
          <div class="status-actions" role="group" aria-label="Role status">
            <button class="btn btn--ghost" class:is-on={selected.status === 'saved'} type="button" onclick={() => setStatus('saved')} disabled={statusSaving}>Save</button>
            <button class="btn btn--ghost" class:is-on={selected.status === 'applied'} type="button" onclick={() => setStatus('applied')} disabled={statusSaving}>Applied</button>
            <button class="btn btn--ghost" class:is-on={selected.status === 'passed'} type="button" onclick={() => setStatus('passed')} disabled={statusSaving}>Pass</button>
          </div>
        </header>

        <section class="description">
          <h2>Description</h2>
          {#if selected.description?.trim()}
            <div class="description__text">{selected.description}</div>
          {:else}
            <p class="description__empty">No description was captured for this role.</p>
          {/if}
        </section>

        <section class="letter">
          <header class="letter__bar">
            <div>
              <h2>Cover letter</h2>
              <p class="letter__state">{letterState}</p>
            </div>
            <div class="letter__actions">
              <button class="btn btn--primary" type="button" onclick={writeCoverLetter} disabled={writing || saving}>
                {writing ? 'Writing…' : savedLetter.trim() ? 'Write again' : 'Write cover letter'}
              </button>
              <button class="btn btn--ghost" type="button" onclick={saveCoverLetter} disabled={!dirty || saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button class="btn btn--ghost" type="button" onclick={copyCoverLetter} disabled={!letterDraft}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </header>

          {#if pendingGenerated}
            <div class="banner">
              <p>A new cover letter is ready. Your unsaved edits are still in the editor.</p>
              <div class="banner__actions">
                <button class="btn btn--primary" type="button" onclick={useGenerated}>Use new letter</button>
                <button class="btn btn--ghost" type="button" onclick={keepEdits}>Keep my edits</button>
              </div>
            </div>
          {/if}

          {#if letterError}
            <p class="detail__error" role="alert">{letterError}</p>
          {/if}

          {#if writing}
            <p class="letter__empty">Writing a cover letter from your resume…</p>
          {:else if !savedLetter.trim() && !letterDraft.trim()}
            <p class="letter__empty">No cover letter yet. Write one when you want to apply.</p>
          {/if}
          <textarea class="letter__input" aria-label="Cover letter" bind:value={letterDraft}></textarea>
        </section>
      </article>
    {:else}
      <div class="reader__empty">
        <p>Select a role to read the description and cover letter.</p>
      </div>
    {/if}
  </main>
</div>

<style>
  .workspace {
    display: grid;
    grid-template-columns: 360px minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }

  .rail {
    grid-column: 1;
    grid-row: 2;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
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

  .rail__actions {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
  }

  .search,
  .filter select {
    font: inherit;
    font-size: 14px;
    padding: 8px 10px;
    width: 100%;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
  }

  .search:focus,
  .filter select:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .filter-grid {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 8px;
  }

  .filter {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .filter span {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-faint);
  }

  .company-filter {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    max-height: 88px;
    overflow: auto;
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
  }

  .chip.active,
  .btn.is-on {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent-hover);
    font-weight: 600;
  }

  .rail__count {
    display: flex;
    justify-content: space-between;
    margin: 0;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--ink-faint);
  }

  .text-button {
    border: none;
    background: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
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

  .rail__hint--inline {
    padding: 0;
  }

  .rail__hint--error {
    color: var(--danger);
  }

  .joblist {
    list-style: none;
    margin: 0;
    padding: 8px;
  }

  .jobitem {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 100%;
    text-align: left;
    font: inherit;
    padding: 11px 12px;
    border: 1px solid transparent;
    border-left: 3px solid transparent;
    border-radius: 10px;
    background: transparent;
    cursor: pointer;
  }

  .jobitem:hover {
    background: var(--surface-sunken);
  }

  .jobitem.active {
    background: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .jobitem__top {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    align-items: flex-start;
  }

  .jobitem__title {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ink);
  }

  .jobitem__company,
  .jobitem__meta {
    font-size: 12px;
    color: var(--ink-faint);
  }

  .jobitem__meta {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }

  .pill {
    flex: none;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--surface-sunken);
    color: var(--ink-muted);
  }

  .pill--new { background: var(--accent-soft); color: var(--accent-hover); }
  .pill--saved { background: #f8efe4; color: #8a5a2a; }
  .pill--applied { background: #e7f6ee; color: #1b7a4a; }
  .pill--passed { color: var(--ink-faint); }

  .reader {
    grid-column: 2;
    grid-row: 2;
    min-width: 0;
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
    font-size: 15px;
  }

  .detail {
    max-width: 820px;
    margin: 0 auto;
    padding: 32px 32px 72px;
  }

  .back {
    display: none;
    margin-bottom: 14px;
    border: none;
    background: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .detail__title {
    margin: 0 0 8px;
    font-size: 30px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.2;
  }

  .detail__sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    color: var(--ink-muted);
    font-size: 14px;
  }

  .detail__link {
    color: var(--accent);
    font-weight: 600;
    text-decoration: none;
  }

  .detail__link:hover {
    text-decoration: underline;
  }

  .status-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }

  .description {
    margin-top: 28px;
  }

  .description h2,
  .letter h2 {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-faint);
  }

  .description__text {
    max-height: 240px;
    overflow: auto;
    margin-top: 10px;
    padding: 14px 16px;
    white-space: pre-wrap;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    font-size: 14px;
    line-height: 1.6;
  }

  .description__empty,
  .letter__empty {
    margin: 10px 0 0;
    color: var(--ink-faint);
    font-size: 14px;
  }

  .letter {
    margin-top: 28px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 18px 20px 20px;
    box-shadow: 0 1px 2px rgba(28, 25, 23, 0.04), 0 12px 32px rgba(28, 25, 23, 0.04);
  }

  .letter:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .letter__bar {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    align-items: flex-start;
  }

  .letter__state {
    margin: 2px 0 0;
    color: var(--ink-muted);
    font-size: 13px;
  }

  .letter__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }

  .letter__input {
    display: block;
    width: 100%;
    min-height: 280px;
    margin-top: 12px;
    resize: vertical;
    border: none;
    padding: 0;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: 16px;
    line-height: 1.7;
  }

  .letter__input:focus {
    outline: none;
  }

  .banner {
    margin-top: 14px;
    padding: 12px;
    border-radius: 10px;
    background: var(--accent-soft);
  }

  .banner p {
    margin: 0 0 10px;
    font-size: 14px;
  }

  .banner__actions {
    display: flex;
    gap: 8px;
  }

  .detail__error {
    margin: 12px 0 0;
    padding: 8px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    border-radius: 8px;
    font-size: 13px;
  }

  @media (max-width: 800px) {
    .workspace {
      grid-template-columns: 1fr;
    }

    .rail {
      overflow: auto;
    }

    .rail__list {
      overflow: visible;
      flex: none;
    }

    .back {
      display: inline-flex;
    }

    .workspace:not(.show-reader) .reader {
      display: none;
    }

    .workspace.show-reader .rail {
      display: none;
    }

    .workspace.show-reader .reader {
      grid-column: 1;
    }

    .filter-grid {
      grid-template-columns: 1fr;
    }

    .detail {
      padding: 20px 16px 48px;
    }

    .detail__title {
      font-size: 24px;
    }

    .letter__bar {
      flex-direction: column;
    }
  }
</style>
