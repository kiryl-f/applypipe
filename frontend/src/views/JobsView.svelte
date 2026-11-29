<script lang="ts">
  import { onMount } from 'svelte';
  import {
    deleteJob,
    fetchJobs,
    fetchQueueSummary,
    requestCoverLetter,
    updateCoverLetter,
    updateJobDetails,
    updateJobStatus,
    type Job,
    type JobFacets,
    type JobList,
    type JobQuery,
    type JobStatus,
    type QueueSummary,
  } from '../lib/api';
  import JobsPageHeader from '../components/JobsPageHeader.svelte';
  import { formatQueueActivity } from '../lib/queueActivity';
  import { setShellQueueHint } from '../lib/shellQueue';
  import LoadingBlock from '../components/LoadingBlock.svelte';
  import InlineFeedback from '../components/InlineFeedback.svelte';
  import JobFilters from '../components/JobFilters.svelte';
  import JobListItem from '../components/JobListItem.svelte';
  import { jobDetailPath } from '../lib/routes';
  import { navigate } from '../lib/router';

  interface Props {
    selectedJobId: number | null;
  }

  let { selectedJobId }: Props = $props();

  const POLL_MS = 4000;

  let jobs = $state<Job[]>([]);
  let facets = $state<JobFacets>({ companies: [], locations: [], sources: [] });
  let matched = $state(0);
  let total = $state(0);
  let truncated = $state(false);
  let loading = $state(true);
  let listRefreshing = $state(false);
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

  let queueSummary = $state<QueueSummary | null>(null);
  const searchRunning = $derived(
    (queueSummary?.tasks ?? []).some((task) => task.type === 'search' && task.status === 'PROCESSING')
  );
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
  let detailsSaving = $state(false);
  let deleting = $state(false);
  let statusSaving = $state(false);
  let letterError = $state<string | null>(null);
  let descriptionDraft = $state('');
  let savedDescription = $state('');
  let notesDraft = $state('');
  let savedNotes = $state('');

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  let detailFeedback = $state<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null);

  const dirty = $derived(letterDraft !== savedLetter);
  const detailsDirty = $derived(descriptionDraft !== savedDescription || notesDraft !== savedNotes);
  const selected = $derived(jobs.find((job) => job.id === selectedId) ?? null);
  const writingIds = $derived(
    new Set(
      (queueSummary?.tasks ?? [])
        .filter((task) => task.type === 'cover_letter' && task.jobId !== null)
        .map((task) => task.jobId as number)
    )
  );
  const writing = $derived(selected !== null && writingIds.has(selected.id));
  const showReader = $derived(selectedId !== null || (total === 0 && !loading && !error));
  const canGoBack = $derived(selectedId !== null);
  const filtersActive = $derived(
    query.trim() !== '' ||
      company !== 'ALL' ||
      location !== 'ALL' ||
      source !== 'ALL' ||
      status !== 'active' ||
      hasLetter !== 'any' ||
      postedWithin !== 'any'
  );
  const advancedFiltersActive = $derived(
    company !== 'ALL' ||
      location !== 'ALL' ||
      source !== 'ALL' ||
      postedWithin !== 'any' ||
      hasLetter !== 'any'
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
  const descriptionOpen = $derived((selected?.description?.trim().length ?? 0) <= 480);

  const activeFilterCount = $derived.by(() => {
    let count = 0;
    if (query.trim()) count += 1;
    if (status !== 'active') count += 1;
    if (hasLetter !== 'any') count += 1;
    if (postedWithin !== 'any') count += 1;
    if (location !== 'ALL') count += 1;
    if (source !== 'ALL') count += 1;
    if (company !== 'ALL') count += 1;
    return count;
  });

  const nextAction = $derived.by(() => {
    if (!selected || writing) return null;
    const hasLetterText = Boolean((savedLetter || letterDraft).trim());
    if (!hasLetterText) {
      return {
        message: 'Next: write a cover letter for this role.',
        primary: 'write' as const,
        label: 'Write cover letter',
      };
    }
    if (letterDraft.trim()) {
      return {
        message: 'Next: copy your cover letter into the application.',
        primary: 'copy' as const,
        label: copied ? 'Copied' : 'Copy cover letter',
      };
    }
    return null;
  });

  $effect(() => {
    setShellQueueHint(formatQueueActivity(queueSummary, jobs));
  });

  onMount(() => {
    selectedId = selectedJobId;
    void loadJobs();
    void refreshQueue();
    return () => {
      setShellQueueHint(null);
      stopPolling();
      if (queryTimer) clearTimeout(queryTimer);
      if (copyTimer) clearTimeout(copyTimer);
    };
  });

  $effect(() => {
    const fromUrl = selectedJobId;
    if (fromUrl === selectedId) return;
    selectedId = fromUrl;
    const job = fromUrl !== null ? (jobs.find((item) => item.id === fromUrl) ?? null) : null;
    adoptLetter(job, true);
    adoptDetails(job, true);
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
    if (silent) {
      listRefreshing = true;
    } else {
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
      if (request === listRequest) {
        if (silent) listRefreshing = false;
        else loading = false;
      }
    }
  }

  function showDetailFeedback(tone: 'success' | 'error' | 'info', message: string): void {
    detailFeedback = { tone, message };
  }

  function clearDetailFeedback(): void {
    detailFeedback = null;
  }

  function reloadFromFilters(): void {
    void loadJobs({ silent: true });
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
    } else if (selectedId === null && selectedJobId === null && list.jobs.length > 0 && preferWideLayout()) {
      selectedId = list.jobs[0].id;
      navigate(jobDetailPath(list.jobs[0].id), { replace: true });
    } else if (selectedJobId !== null && list.jobs.some((job) => job.id === selectedJobId)) {
      selectedId = selectedJobId;
    }

    const current = list.jobs.find((job) => job.id === selectedId) ?? null;
    adoptLetter(current, hasSelect);
    adoptDetails(current, hasSelect);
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

  function adoptDetails(job: Job | null, force: boolean): void {
    const nextDescription = job?.description ?? '';
    const nextNotes = job?.notes ?? '';
    if (!job || force) {
      descriptionDraft = nextDescription;
      savedDescription = nextDescription;
      notesDraft = nextNotes;
      savedNotes = nextNotes;
      return;
    }
    if (descriptionDraft === savedDescription) {
      descriptionDraft = nextDescription;
      savedDescription = nextDescription;
    }
    if (notesDraft === savedNotes) {
      notesDraft = nextNotes;
      savedNotes = nextNotes;
    }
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
        const next = jobs.find((job) => job.id === selectedId) ?? null;
        adoptLetter(next, true);
        adoptDetails(next, true);
      }
      return;
    }
    jobs = jobs.map((job) => (job.id === updated.id ? updated : job));
  }

  function selectJob(id: number): void {
    queueNotice = null;
    detailFeedback = null;
    selectedId = id;
    const next = jobs.find((job) => job.id === id) ?? null;
    adoptLetter(next, true);
    adoptDetails(next, true);
    navigate(jobDetailPath(id));
  }

  function backToList(): void {
    selectedId = null;
    navigate('/jobs');
  }

  function handleSearchStarted(): void {
    trackEnqueue = true;
    queueNotice = null;
    void refreshQueue();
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
      if (statusToSave === 'new') {
        showDetailFeedback('success', 'Cleared status');
      } else {
        showDetailFeedback('success', `Marked as ${statusLabel(statusToSave)}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update status';
      letterError = msg;
      showDetailFeedback('error', msg);
    } finally {
      statusSaving = false;
    }
  }

  async function saveDetails(): Promise<void> {
    if (!selected || !detailsDirty || detailsSaving) return;
    const id = selected.id;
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
      mergeJob(updated);
      showDetailFeedback('success', 'Role details saved');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save role details';
      showDetailFeedback('error', msg);
    } finally {
      detailsSaving = false;
    }
  }

  async function removeRole(): Promise<void> {
    if (!selected || deleting) return;
    const title = selected.title || 'this role';
    if (!window.confirm(`Delete "${title}"? This cannot be undone.`)) return;
    const id = selected.id;
    deleting = true;
    try {
      await deleteJob(id);
      jobs = jobs.filter((job) => job.id !== id);
      matched = Math.max(0, matched - 1);
      total = Math.max(0, total - 1);
      selectedId = null;
      adoptLetter(null, true);
      adoptDetails(null, true);
      navigate('/jobs');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete role';
      showDetailFeedback('error', msg);
    } finally {
      deleting = false;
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
      showDetailFeedback('success', 'Cover letter saved');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save cover letter';
      letterError = msg;
      showDetailFeedback('error', msg);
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
      queueNotice = null;
      showDetailFeedback('info', 'Cover letter queued');
      void refreshQueue();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to write cover letter';
      letterError = msg;
      showDetailFeedback('error', msg);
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
    showDetailFeedback('success', 'Copied to clipboard');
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
  <JobsPageHeader
    lastSearch={queueSummary?.lastSearch ?? null}
    searching={searchRunning}
    onsearching={handleSearchStarted}
    summary={queueSummary}
    notice={queueNotice}
    error={queueError}
    {jobs}
  />

  <aside class="rail">
    <div class="rail__filters">
      <JobFilters
        bind:query
        bind:status
        bind:hasLetter
        bind:company
        bind:location
        bind:source
        bind:postedWithin
        {matched}
        {total}
        {truncated}
        jobCount={jobs.length}
        {facets}
        {companyOptions}
        {filtersActive}
        {advancedFiltersActive}
        {activeFilterCount}
        sourceLabel={(value) => sourceLabel(value)}
        onqueryinput={onQueryInput}
        onfilterchange={reloadFromFilters}
        onclear={clearFilters}
      />
    </div>

    <div class="rail__list">
      {#if loading}
        <div class="rail__hint rail__loading">
          <LoadingBlock variant="inline" label="Loading roles…" />
        </div>
      {:else if error}
        <p class="rail__hint rail__hint--error" role="alert">{error}</p>
      {:else if jobs.length === 0}
        <p class="rail__hint">
          {#if total === 0}
            No roles yet. <a href="/profile" data-router-link>Set up Profile</a>, run search, or <a href="/add" data-router-link>add a role</a>.
          {:else}
            No roles match these filters.
          {/if}
        </p>
      {:else}
        <ul class="joblist" class:list--busy={listRefreshing}>
          {#each jobs as job (job.id)}
            <JobListItem
              {job}
              active={job.id === selectedId}
              writing={writingIds.has(job.id)}
              {formatWhen}
              {sourceLabel}
              {statusLabel}
              onselect={selectJob}
            />
          {/each}
        </ul>
      {/if}
    </div>
  </aside>

  <main class="reader">
    {#if total === 0 && !loading && !error}
      <div class="reader__empty reader__onboard">
        <h2 class="onboard__title">Start your pipeline</h2>
        <ol class="onboard__steps">
          <li>
            <strong>Step 1</strong> — <a href="/profile" data-router-link>Complete Profile</a> (resume, keywords, boards)
          </li>
          <li><strong>Step 2</strong> — Tap <strong>Run search</strong> at the top of this page</li>
          <li>
            <strong>Step 3</strong> — Open a role and write a cover letter, or
            <a href="/add" data-router-link>paste a role</a> you found elsewhere
          </li>
        </ol>
      </div>
    {:else if loading && !selected}
      <div class="reader__empty">
        <LoadingBlock variant="page" label="Loading role…" />
      </div>
    {:else if selected}
      <article class="detail">
        {#if canGoBack}
          <button class="btn btn--ghost back" type="button" onclick={backToList}>All roles</button>
        {/if}

        <InlineFeedback
          tone={detailFeedback?.tone ?? 'info'}
          message={detailFeedback?.message ?? null}
          ondismiss={clearDetailFeedback}
        />

        {#if nextAction}
          <div class="detail__next">
            <p class="detail__next-text">{nextAction.message}</p>
            {#if nextAction.primary === 'write'}
              <button
                class="btn btn--primary btn--hero"
                class:btn--busy={writing}
                type="button"
                onclick={writeCoverLetter}
                disabled={writing || saving}
              >
                {writing ? 'Writing…' : nextAction.label}
              </button>
            {:else if nextAction.primary === 'copy'}
              <button
                class="btn btn--primary btn--hero"
                type="button"
                onclick={copyCoverLetter}
                disabled={!letterDraft}
              >
                {nextAction.label}
              </button>
            {/if}
          </div>
        {/if}

        <header class="detail__head">
          <h1 class="detail__title">{selected.title}</h1>
          <p class="detail__sub">
            <span>{selected.company ?? 'Unknown'}</span>
            {#if selected.location}<span>{selected.location}</span>{/if}
            <span>{sourceLabel(selected.source)}</span>
            {#if selected.matchScore > 0}
              <span>{selected.matchScore} keyword {selected.matchScore === 1 ? 'match' : 'matches'}</span>
            {/if}
            {#if selected.appliedAt}
              <span>Applied {formatWhen(selected.appliedAt, selected.appliedAt)}</span>
            {/if}
            {#if selected.url}
              <a class="detail__link" href={selected.url} target="_blank" rel="noreferrer">View posting</a>
            {/if}
          </p>
          <div class="segment" role="group" aria-label="Role status">
            <button type="button" aria-pressed={selected.status === 'saved'} onclick={() => setStatus('saved')} disabled={statusSaving}>
              Save
            </button>
            <button type="button" aria-pressed={selected.status === 'applied'} onclick={() => setStatus('applied')} disabled={statusSaving}>
              Applied
            </button>
            <button type="button" aria-pressed={selected.status === 'passed'} onclick={() => setStatus('passed')} disabled={statusSaving}>
              Pass
            </button>
          </div>
        </header>

        {#key selected.id}
          <div class="detail__section description">
            <details class="description__details" open={descriptionOpen || detailsDirty}>
              <summary>Description</summary>
              <textarea
                class="detail__editor field__input"
                aria-label="Description"
                bind:value={descriptionDraft}
                placeholder="Paste the role description. Cover letters use this text."
              ></textarea>
            </details>
          </div>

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
        {/key}

        <section class="detail__section letter">
          <header class="letter__bar letter__bar--desktop">
            <p class="letter__state">{letterState}</p>
            <div class="letter__actions">
              {#if nextAction?.primary !== 'write'}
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
                <button
                  class="btn btn--ghost"
                  class:btn--busy={saving}
                  type="button"
                  onclick={saveCoverLetter}
                  disabled={saving}
                >
                  {saving ? 'Saving…' : 'Save edits'}
                </button>
              {/if}
              {#if nextAction?.primary !== 'copy' && letterDraft.trim()}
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
          {:else if !savedLetter.trim() && !letterDraft.trim()}
            <p class="letter__empty">No cover letter yet. Write one when you want to apply.</p>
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
          <button
            class="btn btn--ghost"
            class:btn--busy={saving}
            type="button"
            onclick={saveCoverLetter}
            disabled={!dirty || saving}
          >
            Save
          </button>
          <button class="btn btn--text" type="button" onclick={copyCoverLetter} disabled={!letterDraft}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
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
    grid-template-columns: 340px minmax(0, 1fr);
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
    background: var(--surface-raised);
    border-right: 1px solid var(--border);
  }

  .rail__filters {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-bottom: 1px solid var(--border);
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

  .rail__loading {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .rail__hint--error {
    color: var(--danger);
  }

  .joblist {
    list-style: none;
    margin: 0;
    padding: 0;
  }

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

  .reader__onboard {
    flex-direction: column;
    align-items: flex-start;
    max-width: 420px;
    margin: 0 auto;
    padding: 48px 24px;
    color: var(--ink-muted);
  }

  .onboard__title {
    margin: 0 0 16px;
    font-size: 22px;
    font-weight: 600;
    color: var(--ink);
    letter-spacing: -0.02em;
  }

  .onboard__steps {
    margin: 0;
    padding-left: 20px;
    font-size: 15px;
    line-height: 1.6;
  }

  .onboard__steps a {
    color: var(--ink);
    font-weight: 500;
  }

  .rail__hint a {
    color: var(--ink);
    font-weight: 500;
  }

  .detail {
    max-width: 680px;
    margin: 0 auto;
    padding: 28px 32px 72px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .detail__next {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
    border: 1px solid var(--separator);
  }

  .detail__next-text {
    margin: 0;
    font-size: 15px;
    font-weight: 500;
    color: var(--ink);
    line-height: 1.4;
  }

  .detail__head {
    margin: 0;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--separator);
  }

  .detail__section {
    padding: 16px 0;
    border-bottom: 1px solid var(--separator);
  }

  .detail__section.letter {
    border-bottom: none;
    padding-bottom: 0;
  }

  .back {
    display: none;
    width: 100%;
    margin-bottom: 4px;
    justify-content: center;
  }

  .description__details {
    margin: 0;
  }

  .detail__title {
    margin: 0;
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }

  .detail__sub {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    margin: 8px 0 0;
    color: var(--ink-muted);
    font-size: 14px;
  }

  .detail__link {
    color: var(--ink);
    text-underline-offset: 2px;
  }

  .segment {
    display: inline-flex;
    margin-top: 16px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    overflow: hidden;
  }

  .segment button {
    padding: 5px 12px;
    border: none;
    border-right: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink-muted);
    font-size: 13px;
    cursor: pointer;
  }

  .segment button:last-child {
    border-right: none;
  }

  .segment button:hover:not(:disabled) {
    background: var(--surface-sunken);
    color: var(--ink);
  }

  .segment button[aria-pressed='true'] {
    background: var(--accent);
    color: #ffffff;
  }

  .segment button:disabled {
    cursor: default;
  }

  .segment button:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: -2px;
  }

  .description summary,
  .description__details summary {
    cursor: pointer;
    font-size: 14px;
    font-weight: 600;
    color: var(--ink);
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
      display: flex;
    }

    .letter__bar--desktop {
      display: none;
    }

    .detail {
      padding: 16px 16px 88px;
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

    .detail__title {
      font-size: 24px;
    }

    .letter__bar {
      flex-direction: column;
    }
  }
</style>
