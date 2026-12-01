<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchJobs,
    fetchQueueSummary,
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
  import { isFromLatestSearch, sourceLabel } from '../lib/searchPresentation';
  import LoadingBlock from '../components/LoadingBlock.svelte';
  import JobFilters from '../components/JobFilters.svelte';
  import JobListItem from '../components/JobListItem.svelte';
  import RoleDetail from '../components/RoleDetail.svelte';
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
  let fit = $state('any');
  let hasLetter = $state('any');
  let postedWithin = $state('any');
  let queryTimer: ReturnType<typeof setTimeout> | null = null;

  let selectedId = $state<number | null>(null);
  let cursorId = $state<number | null>(null);

  let queueSummary = $state<QueueSummary | null>(null);
  const searchRunning = $derived(
    (queueSummary?.tasks ?? []).some((task) => task.type === 'search' && task.status === 'PROCESSING')
  );
  const searchQueued = $derived(
    (queueSummary?.tasks ?? []).some((task) => task.type === 'search' && task.status === 'PENDING')
  );
  let queueError = $state<string | null>(null);
  let queueNotice = $state<string | null>(null);
  let activeCount = 0;
  let trackEnqueue = false;
  let seenSearchAt: string | null = null;
  let queueRequest = 0;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;

  let statusSaving = $state(false);
  let notAFitOpen = $state(false);

  function isTucked(job: Job): boolean {
    return job.status === 'new' && job.fit?.level === 1;
  }

  const tuckedJobs = $derived(jobs.filter((job) => isTucked(job)));
  const forceShowTucked = $derived(
    (query.trim() !== '' || status !== 'active') && jobs.length > 0 && jobs.every((job) => isTucked(job))
  );
  const showTucked = $derived(notAFitOpen || forceShowTucked);
  const openJobs = $derived(jobs.filter((job) => !isTucked(job)));
  const visibleJobs = $derived(showTucked ? [...openJobs, ...tuckedJobs] : openJobs);
  const tuckedAway = $derived(showTucked ? 0 : tuckedJobs.length);

  const selected = $derived(jobs.find((job) => job.id === selectedId) ?? null);
  const highlightedId = $derived(selectedId ?? cursorId);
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
      fit !== 'any' ||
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
  const activeFilterCount = $derived.by(() => {
    let count = 0;
    if (query.trim()) count += 1;
    if (status !== 'active') count += 1;
    if (fit !== 'any') count += 1;
    if (hasLetter !== 'any') count += 1;
    if (postedWithin !== 'any') count += 1;
    if (location !== 'ALL') count += 1;
    if (source !== 'ALL') count += 1;
    if (company !== 'ALL') count += 1;
    return count;
  });

  $effect(() => {
    setShellQueueHint(formatQueueActivity(queueSummary, jobs));
  });

  onMount(() => {
    selectedId = selectedJobId;
    if (selectedJobId !== null) cursorId = selectedJobId;
    window.addEventListener('keydown', onKeyDown);
    void loadJobs();
    void refreshQueue();
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      setShellQueueHint(null);
      stopPolling();
      if (queryTimer) clearTimeout(queryTimer);
    };
  });

  $effect(() => {
    const fromUrl = selectedJobId;
    if (fromUrl === selectedId) return;
    selectedId = fromUrl;
    if (fromUrl !== null) cursorId = fromUrl;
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
    if (fit === 'unchecked') params.fit = 'unchecked';
    else if (fit === '2' || fit === '3' || fit === '4' || fit === '5') params.minFit = Number(fit) as 2 | 3 | 4 | 5;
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

  function reloadFromFilters(): void {
    void loadJobs({ silent: true });
  }

  function applyJobList(list: JobList, selectId?: number): void {
    jobs = list.jobs;
    facets = list.facets;
    matched = list.matched;
    total = list.total;
    truncated = list.truncated;

    const firstId = visibleJobs[0]?.id ?? null;
    const hasSelect = selectId !== undefined && list.jobs.some((job) => job.id === selectId);
    if (hasSelect) {
      selectedId = selectId ?? null;
    } else if (selectedId !== null && !list.jobs.some((job) => job.id === selectedId)) {
      selectedId = preferWideLayout() ? firstId : null;
    } else if (selectedId === null && selectedJobId === null && list.jobs.length > 0 && preferWideLayout()) {
      selectedId = firstId;
      if (firstId !== null) navigate(jobDetailPath(firstId), { replace: true });
    } else if (selectedJobId !== null && list.jobs.some((job) => job.id === selectedJobId)) {
      selectedId = selectedJobId;
    }

    if (cursorId !== null && !visibleJobs.some((job) => job.id === cursorId)) {
      cursorId = firstId ?? selectedId;
    } else if (selectedId !== null) {
      cursorId = selectedId;
    } else if (cursorId === null && visibleJobs.length > 0 && !preferWideLayout()) {
      cursorId = firstId;
    }

    if (selectId !== undefined && !hasSelect) {
      queueNotice = 'Saved. It is hidden by the current filters.';
    }
  }

  function jobMatches(job: Job): boolean {
    if (status === 'active' && job.status === 'passed') return false;
    if (status !== 'active' && status !== 'all' && job.status !== status) return false;
    if (fit === 'unchecked' && job.fit) return false;
    if (fit === '2' || fit === '3' || fit === '4' || fit === '5') {
      if (!job.fit || job.fit.level < Number(fit)) return false;
    }
    const has = Boolean((job.coverLetter ?? '').trim());
    if (hasLetter === 'yes' && !has) return false;
    if (hasLetter === 'no' && has) return false;
    return true;
  }

  function mergeJob(updated: Job): void {
    if (!jobMatches(updated)) {
      const index = visibleJobs.findIndex((job) => job.id === updated.id);
      const neighborId = visibleJobs[index + 1]?.id ?? visibleJobs[index - 1]?.id ?? null;
      jobs = jobs.filter((job) => job.id !== updated.id);
      matched = Math.max(0, matched - 1);
      if (selectedId === updated.id) {
        if (neighborId) selectJob(neighborId);
        else {
          selectedId = null;
          cursorId = null;
          navigate('/jobs');
        }
      }
      return;
    }
    jobs = jobs.map((job) => (job.id === updated.id ? updated : job));
  }

  function scrollRoleIntoView(id: number): void {
    queueMicrotask(() => {
      document.getElementById(`role-${id}`)?.scrollIntoView({ block: 'nearest' });
    });
  }

  function selectJob(id: number): void {
    queueNotice = null;
    cursorId = id;
    selectedId = id;
    navigate(jobDetailPath(id));
    scrollRoleIntoView(id);
  }

  function focusCursor(id: number): void {
    cursorId = id;
    scrollRoleIntoView(id);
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
    fit = 'any';
    hasLetter = 'any';
    postedWithin = 'any';
    void loadJobs({ silent: true });
  }

  async function applyStatus(
    job: Job,
    next: JobStatus,
    options: { advance: boolean; openNext: boolean }
  ): Promise<void> {
    if (statusSaving) return;
    const index = visibleJobs.findIndex((item) => item.id === job.id);
    const neighborId = index === -1 ? null : (visibleJobs[index + 1]?.id ?? visibleJobs[index - 1]?.id ?? null);
    const wasOpen = selectedId === job.id;
    statusSaving = true;
    try {
      const updated = await updateJobStatus(job.id, next);
      if (jobMatches(updated)) {
        jobs = jobs.map((item) => (item.id === updated.id ? updated : item));
      } else {
        jobs = jobs.filter((item) => item.id !== updated.id);
        matched = Math.max(0, matched - 1);
      }
      const stillThere = jobs.some((item) => item.id === updated.id);
      if (stillThere && !options.advance) return;
      const target = neighborId !== null && jobs.some((item) => item.id === neighborId) ? neighborId : null;
      const open = wasOpen || (options.openNext && preferWideLayout());
      if (target) {
        if (open) selectJob(target);
        else focusCursor(target);
      } else if (wasOpen) {
        selectedId = null;
        cursorId = null;
        navigate('/jobs');
      } else {
        cursorId = null;
      }
    } catch (err) {
      throw err instanceof Error ? err : new Error('Failed to update status');
    } finally {
      statusSaving = false;
    }
  }

  function highlightedJob(): Job | null {
    const id = selectedId ?? cursorId;
    if (id === null) return null;
    return jobs.find((job) => job.id === id) ?? null;
  }

  function moveCursor(delta: number): void {
    const list = visibleJobs;
    if (list.length === 0) return;
    const currentId = selectedId ?? cursorId;
    let index = list.findIndex((job) => job.id === currentId);
    if (index === -1) index = delta > 0 ? -1 : list.length;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= list.length) return;
    const id = list[nextIndex].id;
    if (selectedId !== null || preferWideLayout()) selectJob(id);
    else focusCursor(id);
  }

  function isTextEntry(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return target.isContentEditable;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTextEntry(event.target)) return;
    const key = event.key;
    if (key === 'j' || key === 'ArrowDown') {
      event.preventDefault();
      moveCursor(1);
    } else if (key === 'k' || key === 'ArrowUp') {
      event.preventDefault();
      moveCursor(-1);
    } else if (key === 's' || key === 'S') {
      const job = highlightedJob();
      if (!job || statusSaving || job.status === 'saved') return;
      event.preventDefault();
      void applyStatus(job, 'saved', { advance: false, openNext: false });
    } else if (key === 'p' || key === 'P') {
      const job = highlightedJob();
      if (!job || statusSaving || job.status === 'passed') return;
      event.preventDefault();
      void applyStatus(job, 'passed', { advance: true, openNext: selectedId !== null || preferWideLayout() });
    }
  }

  function handleRemoved(id: number): void {
    const index = visibleJobs.findIndex((job) => job.id === id);
    const neighborId = visibleJobs[index + 1]?.id ?? visibleJobs[index - 1]?.id ?? null;
    jobs = jobs.filter((job) => job.id !== id);
    matched = Math.max(0, matched - 1);
    total = Math.max(0, total - 1);
    if (selectedId !== id) return;
    if (neighborId && preferWideLayout()) selectJob(neighborId);
    else {
      selectedId = null;
      cursorId = neighborId;
      navigate('/jobs');
    }
  }

  function handleCoverQueued(): void {
    trackEnqueue = true;
    queueNotice = null;
    void refreshQueue();
  }
</script>

<div class="workspace" class:show-reader={showReader}>
  <JobsPageHeader
    lastSearch={queueSummary?.lastSearch ?? null}
    searching={searchRunning}
    queued={searchQueued}
    onsearching={handleSearchStarted}
    notice={queueNotice}
    error={queueError}
  />

  <aside class="rail">
    <div class="rail__filters">
      <JobFilters
        bind:query
        bind:status
        bind:fit
        bind:hasLetter
        bind:company
        bind:location
        bind:source
        bind:postedWithin
        {matched}
        {total}
        {tuckedAway}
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
        {#snippet roleRow(job: Job)}
          <JobListItem
            {job}
            active={job.id === highlightedId}
            fresh={isFromLatestSearch(job.createdAt, queueSummary?.lastSearch?.createdAt)}
            writing={writingIds.has(job.id)}
            busy={statusSaving}
            onselect={selectJob}
            onsave={(item) => applyStatus(item, 'saved', { advance: false, openNext: false })}
            onpass={(item) =>
              applyStatus(item, 'passed', { advance: true, openNext: preferWideLayout() })}
          />
        {/snippet}
        <ul class="joblist" class:list--busy={listRefreshing}>
          {#each openJobs as job (job.id)}
            {@render roleRow(job)}
          {/each}
          {#if tuckedJobs.length > 0 && !forceShowTucked}
            <li class="tucked">
              <button
                class="tucked__toggle"
                type="button"
                aria-expanded={showTucked}
                onclick={() => (notAFitOpen = !notAFitOpen)}
              >
                Not a fit ({tuckedJobs.length})
              </button>
            </li>
          {/if}
          {#if showTucked}
            {#each tuckedJobs as job (job.id)}
              {@render roleRow(job)}
            {/each}
          {/if}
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
            <strong>Step 1</strong> — <a href="/profile" data-router-link>Complete Profile</a> (resume, job titles, boards)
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
      {#key selected.id}
        <RoleDetail
          job={selected}
          {writing}
          statusBusy={statusSaving}
          {canGoBack}
          onback={backToList}
          onstatus={(next) => applyStatus(selected, next, { advance: next === 'passed', openNext: true })}
          onchange={mergeJob}
          onremove={handleRemoved}
          onqueued={handleCoverQueued}
        />
      {/key}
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

  .tucked {
    border-bottom: 1px solid var(--separator);
  }

  .tucked__toggle {
    width: 100%;
    text-align: left;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    color: var(--ink-muted);
    padding: 10px 12px;
    border: none;
    background: transparent;
    cursor: pointer;
  }

  .tucked__toggle:hover {
    background: var(--surface-sunken);
  }

  .tucked__toggle:focus-visible {
    outline: 1px solid var(--ink);
    outline-offset: -1px;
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

    .workspace:not(.show-reader) .reader {
      display: none;
    }

    .workspace.show-reader .rail {
      display: none;
    }

    .workspace.show-reader .reader {
      grid-column: 1;
    }
  }
</style>
