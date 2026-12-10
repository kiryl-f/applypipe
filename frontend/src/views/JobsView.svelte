<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import PasteJobForm from '../components/PasteJobForm.svelte';
  import JobListItem from '../components/JobListItem.svelte';
  import LoadingBlock from '../components/LoadingBlock.svelte';
  import RoleDetail from '../components/RoleDetail.svelte';
  import TopBar from '../components/TopBar.svelte';
  import {
    fetchJob,
    fetchJobs,
    fetchQueueSummary,
    updateJobStatus,
    type CvListState,
    type Job,
    type JobFacets,
    type JobList,
    type JobQuery,
    type JobStatus,
    type QueueSummary,
    type StatusCounts,
  } from '../lib/api';
  import { cvScoreTitle } from '../lib/cvText';
  import { overlay } from '../lib/overlay';
  import { formatQueueActivity } from '../lib/queueActivity';
  import { jobDetailPath, jobsTabPath, type JobsSort, type JobsTab } from '../lib/routes';
  import { navigate } from '../lib/router';
  import { explainRun, isFromLatestSearch, sourceLabel } from '../lib/searchPresentation';

  interface Props {
    selectedJobId: number | null;
    urlTab: JobsTab | null;
    urlSort: JobsSort;
    addOpen: boolean;
    username: string;
    signingOut: boolean;
    signOutError: string | null;
    onsignout: () => void;
  }

  let {
    selectedJobId,
    urlTab,
    urlSort,
    addOpen,
    username,
    signingOut,
    signOutError,
    onsignout,
  }: Props = $props();

  const POLL_MS = 4000;
  type Chip = 'all' | '4' | '3' | 'unchecked' | 'fresh';

  let jobs = $state<Job[]>([]);
  let facets = $state<JobFacets>({ companies: [], locations: [], sources: [] });
  let counts = $state<StatusCounts>({ new: 0, saved: 0, applied: 0, passed: 0 });
  let matched = $state(0);
  let total = $state(0);
  let truncated = $state(false);
  let loading = $state(true);
  let listRefreshing = $state(false);
  let error = $state<string | null>(null);
  let statusError = $state<string | null>(null);
  let initialLoaded = false;
  let listRequest = 0;
  let routeToken = 0;

  let tab = $state<JobsTab>('inbox');
  let sort = $state<JobsSort>('fit');
  let cvState = $state<CvListState | null>(null);
  let sortOpen = $state(false);
  let sortButton = $state<HTMLButtonElement | null>(null);
  let listedStatus = $state<JobStatus>('new');
  let chip = $state<Chip>('all');
  let query = $state('');
  let company = $state('ALL');
  let location = $state('ALL');
  let source = $state('ALL');
  let hasLetter = $state('any');
  let postedWithin = $state('any');
  let queryTimer: ReturnType<typeof setTimeout> | null = null;
  let filtersOpen = $state(false);
  let filtersButton = $state<HTMLButtonElement | null>(null);

  let selectedId = $state<number | null>(null);
  let cursorId = $state<number | null>(null);
  let detailDirty = $state(false);

  let queueSummary = $state<QueueSummary | null>(null);
  let searchDetailsRequest = $state(0);
  let dismissedQuietRun = $state<string | null>(null);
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
  let addDirty = $state(false);
  let wide = $state(window.matchMedia('(min-width: 801px)').matches);
  let chipsFade = $state(false);

  const queueHint = $derived(formatQueueActivity(queueSummary, jobs));
  const quietExplanation = $derived(explainRun(queueSummary?.lastSearch ?? null));
  const showQuietBanner = $derived.by(() => {
    const run = queueSummary?.lastSearch;
    if (!run || tab !== 'inbox' || searchRunning || searchQueued) return false;
    if (run.createdAt && run.createdAt === dismissedQuietRun) return false;
    const added = run.summaries.reduce((sum, row) => sum + row.added, 0);
    return added === 0 && (run.summaries.length > 0 || run.notes.length > 0);
  });
  const popoverCount = $derived(
    (postedWithin !== 'any' ? 1 : 0) +
      (location !== 'ALL' ? 1 : 0) +
      (source !== 'ALL' ? 1 : 0) +
      (company !== 'ALL' ? 1 : 0) +
      (hasLetter !== 'any' ? 1 : 0)
  );
  const filtersNarrowing = $derived(query.trim() !== '' || chip !== 'all' || popoverCount > 0);
  const listed = $derived(
    chip === 'fresh'
      ? jobs.filter((job) => isFromLatestSearch(job.createdAt, queueSummary?.lastSearch?.createdAt))
      : jobs
  );

  function isTucked(job: Job): boolean {
    return job.status === 'new' && job.fit?.level === 1;
  }

  const tuckedJobs = $derived(listed.filter((job) => isTucked(job)));
  const forceShowTucked = $derived(listed.length > 0 && listed.every((job) => isTucked(job)) && filtersNarrowing);
  const showTucked = $derived(notAFitOpen || forceShowTucked);
  const openJobs = $derived(listed.filter((job) => !isTucked(job)));
  const visibleJobs = $derived(showTucked ? [...openJobs, ...tuckedJobs] : openJobs);
  const tuckedAway = $derived(showTucked ? 0 : tuckedJobs.length);
  const cvBlocked = $derived(cvState?.state === 'off' || cvState?.state === 'no-cv');
  const cvReason = $derived(
    cvState?.state === 'off' ? 'Embeddings are off' : cvState?.state === 'no-cv' ? 'Add your CV on Profile first' : ''
  );
  const cvActive = $derived(sort === 'cv' && (cvState?.state === 'ready' || cvState?.state === 'building'));
  const scoreTitle = $derived(cvScoreTitle(cvState?.model ?? ''));
  const shownCount = $derived(chip === 'fresh' ? listed.length : matched);
  const tabTotal = $derived(counts[listedStatus]);
  const selected = $derived(jobs.find((job) => job.id === selectedId) ?? null);
  const writingIds = $derived(
    new Set(
      (queueSummary?.tasks ?? [])
        .filter((task) => task.type === 'cover_letter' && task.jobId !== null)
        .map((task) => task.jobId as number)
    )
  );
  const writing = $derived(selected !== null && writingIds.has(selected.id));
  const companyOptions = $derived.by(() => {
    const names = new Set(facets.companies);
    if (company !== 'ALL') names.add(company);
    return [...names].sort((a, b) => a.localeCompare(b));
  });

  function statusForTab(value: JobsTab): JobStatus {
    if (value === 'saved' || value === 'applied' || value === 'passed') return value;
    return 'new';
  }

  function tabForStatus(status: JobStatus): JobsTab {
    if (status === 'saved' || status === 'applied' || status === 'passed') return status;
    return 'inbox';
  }

  function shiftCounts(from: JobStatus, to: JobStatus): void {
    if (from === to) return;
    counts = {
      ...counts,
      [from]: Math.max(0, counts[from] - 1),
      [to]: counts[to] + 1,
    };
  }

  $effect(() => {
    const adding = addOpen;
    const jobId = adding ? null : selectedJobId;
    const fromQuery = adding ? untrack(() => tab) : urlTab;
    const fromSort = adding ? untrack(() => sort) : urlSort;
    const token = ++routeToken;
    const known = untrack(() => (jobId === null ? undefined : jobs.find((job) => job.id === jobId)));
    void syncRoute(jobId, fromQuery, fromSort, token, known, adding);
  });

  onMount(() => {
    const layout = window.matchMedia('(min-width: 801px)');
    const syncLayout = () => {
      wide = layout.matches;
    };
    syncLayout();
    layout.addEventListener('change', syncLayout);
    window.addEventListener('keydown', onKeyDown);
    void refreshQueue();
    return () => {
      layout.removeEventListener('change', syncLayout);
      window.removeEventListener('keydown', onKeyDown);
      stopPolling();
      if (queryTimer) clearTimeout(queryTimer);
    };
  });

  function markChipOverflow(node: HTMLElement) {
    const update = () => {
      const overflows = node.scrollWidth - node.clientWidth > 1;
      const atEnd = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
      chipsFade = overflows && !atEnd;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener('scroll', update, { passive: true });
    return {
      destroy() {
        observer.disconnect();
        node.removeEventListener('scroll', update);
      },
    };
  }

  async function syncRoute(
    jobId: number | null,
    fromQuery: JobsTab | null,
    fromSort: JobsSort,
    token: number,
    known: Job | undefined,
    adding: boolean
  ): Promise<void> {
    let nextTab: JobsTab = fromQuery ?? 'inbox';
    if (jobId !== null) {
      if (known) nextTab = tabForStatus(known.status);
      else {
        try {
          const job = await fetchJob(jobId);
          if (token !== routeToken) return;
          nextTab = tabForStatus(job.status);
        } catch {
          if (token !== routeToken) return;
        }
      }
    }
    if (token !== routeToken) return;
    const tabChanged = nextTab !== untrack(() => tab);
    const sortChanged = fromSort !== untrack(() => sort);
    tab = nextTab;
    sort = fromSort;
    if (tabChanged || sortChanged || !initialLoaded) {
      if (jobId === null && tabChanged) selectedId = null;
      await loadJobs(jobId !== null ? { selectId: jobId } : undefined);
      return;
    }
    if (jobId !== null) {
      selectedId = jobId;
      cursorId = jobId;
      return;
    }
    if (!adding && !preferWideLayout()) {
      selectedId = null;
      detailDirty = false;
    }
  }

  function preferWideLayout(): boolean {
    return window.matchMedia('(min-width: 801px)').matches;
  }

  function confirmLeave(): boolean {
    if (!detailDirty) return true;
    return window.confirm('Discard unsaved edits on this role?');
  }

  function currentQuery(): JobQuery {
    const params: JobQuery = { status: statusForTab(tab) };
    const needle = query.trim();
    if (needle) params.q = needle;
    if (company !== 'ALL') params.company = company;
    if (location !== 'ALL') params.location = location;
    if (source !== 'ALL') params.source = source;
    if (chip === 'unchecked') params.fit = 'unchecked';
    else if (chip === '4' || chip === '3') params.minFit = Number(chip) as 3 | 4;
    if (hasLetter !== 'any') params.hasLetter = hasLetter;
    if (postedWithin !== 'any') params.postedWithinDays = Number(postedWithin);
    if (sort === 'cv') params.sort = 'cv';
    return params;
  }

  function listPath(nextTab: JobsTab = tab): string {
    return jobsTabPath(nextTab, sort);
  }

  function detailPath(id: number): string {
    return jobDetailPath(id, tab, sort);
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
    if (silent) listRefreshing = true;
    else {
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

  function applyJobList(list: JobList, selectId?: number): void {
    jobs = list.jobs;
    facets = list.facets;
    counts = list.counts;
    matched = list.matched;
    total = list.total;
    truncated = list.truncated;
    cvState = list.cvMatch;
    listedStatus = statusForTab(tab);

    const hasSelect = selectId !== undefined && list.jobs.some((job) => job.id === selectId);
    if (hasSelect) selectedId = selectId ?? null;
    else if (selectedId !== null && !list.jobs.some((job) => job.id === selectedId)) {
      selectedId = preferWideLayout() ? (visibleJobs[0]?.id ?? null) : null;
    } else if (selectedId === null && selectedJobId === null && visibleJobs.length > 0 && preferWideLayout()) {
      selectedId = visibleJobs[0]?.id ?? null;
    } else if (selectedJobId !== null && list.jobs.some((job) => job.id === selectedJobId)) {
      selectedId = selectedJobId;
    }

    if (selectedId !== null && list.jobs.some((job) => job.id === selectedId && isTucked(job))) {
      notAFitOpen = true;
    }

    const firstId = visibleJobs[0]?.id ?? null;
    if (cursorId !== null && !visibleJobs.some((job) => job.id === cursorId)) cursorId = firstId ?? selectedId;
    else if (selectedId !== null) cursorId = selectedId;
    else if (cursorId === null && visibleJobs.length > 0 && !preferWideLayout()) cursorId = firstId;

    if (selectId !== undefined && !hasSelect) queueNotice = 'Saved. It is hidden by the current filters.';
  }

  function jobMatches(job: Job): boolean {
    if (job.status !== statusForTab(tab)) return false;
    if (chip === 'unchecked' && job.fit) return false;
    if ((chip === '4' || chip === '3') && (!job.fit || job.fit.level < Number(chip))) return false;
    if (chip === 'fresh' && !isFromLatestSearch(job.createdAt, queueSummary?.lastSearch?.createdAt)) return false;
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
        if (neighborId) selectJob(neighborId, true);
        else {
          selectedId = null;
          cursorId = null;
          navigate(listPath());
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

  function selectJob(id: number, force = false): void {
    if (!force && id !== selectedId && !confirmLeave()) return;
    queueNotice = null;
    statusError = null;
    cursorId = id;
    selectedId = id;
    navigate(detailPath(id));
    scrollRoleIntoView(id);
  }

  function focusCursor(id: number): void {
    cursorId = id;
    scrollRoleIntoView(id);
  }

  function backToList(): void {
    if (!confirmLeave()) return;
    selectedId = null;
    navigate(listPath());
  }

  function chooseTab(next: JobsTab): void {
    if (!confirmLeave()) return;
    navigate(jobsTabPath(next, sort));
  }

  function chooseSort(next: JobsSort): void {
    sortOpen = false;
    if (next === 'cv' && cvBlocked) return;
    if (next === sort) return;
    const path = selectedId !== null ? jobDetailPath(selectedId, tab, next) : jobsTabPath(tab, next);
    navigate(path);
  }

  function chooseChip(next: Chip): void {
    chip = next;
    void loadJobs({ silent: true });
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

  function clearPopoverFilters(): void {
    company = 'ALL';
    location = 'ALL';
    source = 'ALL';
    hasLetter = 'any';
    postedWithin = 'any';
    filtersOpen = false;
    void loadJobs({ silent: true });
  }

  function requestCloseAdd(): void {
    if (addDirty && !window.confirm('Discard what you typed?')) return;
    addDirty = false;
    if (selectedId !== null) navigate(detailPath(selectedId), { replace: true });
    else navigate(listPath(), { replace: true });
  }

  async function handleCreated(job: Job): Promise<void> {
    tab = 'inbox';
    await loadJobs({ selectId: job.id });
    navigate(detailPath(job.id), { replace: true });
  }

  async function applyStatus(job: Job, next: JobStatus): Promise<void> {
    if (statusSaving) return;
    const index = visibleJobs.findIndex((item) => item.id === job.id);
    const neighborId = index === -1 ? null : (visibleJobs[index + 1]?.id ?? visibleJobs[index - 1]?.id ?? null);
    const wasOpen = selectedId === job.id;
    statusSaving = true;
    statusError = null;
    try {
      const updated = await updateJobStatus(job.id, next);
      shiftCounts(job.status, updated.status);
      if (jobMatches(updated)) jobs = jobs.map((item) => (item.id === updated.id ? updated : item));
      else {
        jobs = jobs.filter((item) => item.id !== updated.id);
        matched = Math.max(0, matched - 1);
      }
      const stillThere = jobs.some((item) => item.id === updated.id);
      if (stillThere) return;
      const target = neighborId !== null && jobs.some((item) => item.id === neighborId) ? neighborId : null;
      const open = wasOpen || preferWideLayout();
      if (target) {
        if (open) selectJob(target, true);
        else focusCursor(target);
      } else if (wasOpen) {
        selectedId = null;
        cursorId = null;
        navigate(listPath());
      } else cursorId = null;
    } catch (err) {
      statusError = err instanceof Error ? err.message : 'Failed to update status';
      throw err instanceof Error ? err : new Error(statusError);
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
    if (!confirmLeave()) return;
    if (selectedId !== null || preferWideLayout()) selectJob(id, true);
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
    if (event.target instanceof Element && event.target.closest('[data-overlay]')) return;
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
      void applyStatus(job, 'saved');
    } else if (key === 'p' || key === 'P') {
      const job = highlightedJob();
      if (!job || statusSaving || job.status === 'passed') return;
      event.preventDefault();
      void applyStatus(job, 'passed');
    } else if (key === 'a' || key === 'A') {
      const job = highlightedJob();
      if (!job || statusSaving || job.status !== 'saved') return;
      event.preventDefault();
      void applyStatus(job, 'applied');
    }
  }

  function handleRemoved(id: number): void {
    const removed = jobs.find((job) => job.id === id);
    const index = visibleJobs.findIndex((job) => job.id === id);
    const neighborId = visibleJobs[index + 1]?.id ?? visibleJobs[index - 1]?.id ?? null;
    jobs = jobs.filter((job) => job.id !== id);
    matched = Math.max(0, matched - 1);
    total = Math.max(0, total - 1);
    if (removed) counts = { ...counts, [removed.status]: Math.max(0, counts[removed.status] - 1) };
    if (selectedId !== id) return;
    if (neighborId && preferWideLayout()) selectJob(neighborId, true);
    else {
      selectedId = null;
      cursorId = neighborId;
      navigate(listPath());
    }
  }

  function handleCoverQueued(): void {
    trackEnqueue = true;
    queueNotice = null;
    void refreshQueue();
  }

  function emptyMessage(): string {
    if (filtersNarrowing) return 'No roles match these filters.';
    if (tab === 'inbox') return 'Inbox is clear. Run a search to look for more.';
    if (tab === 'saved') return 'Nothing saved yet.';
    if (tab === 'applied') return 'Nothing applied yet.';
    return 'Nothing passed yet.';
  }
</script>

<div class="workspace" class:reading={selectedId !== null}>
  <TopBar
    {tab}
    {counts}
    {username}
    {signingOut}
    {signOutError}
    {queueHint}
    lastSearch={queueSummary?.lastSearch ?? null}
    searchProgress={queueSummary?.searchProgress ?? null}
    searching={searchRunning}
    queued={searchQueued}
    detailsRequest={searchDetailsRequest}
    {queueError}
    onsearching={handleSearchStarted}
    ontab={chooseTab}
    onadd={() => navigate('/add')}
    {onsignout}
  />

  <div class="work">
    <aside class="rail">
      <div class="find">
        <input
          type="search"
          placeholder="Search title, company, location"
          aria-label="Search roles"
          bind:value={query}
          oninput={onQueryInput}
        />
      </div>
      <div class="chips">
          <div class="chips__scroll" class:chips__fade={chipsFade} use:markChipOverflow>
          <button class="chip" type="button" aria-pressed={chip === 'all'} onclick={() => chooseChip('all')}>All</button>
          <button class="chip" type="button" aria-pressed={chip === '4'} onclick={() => chooseChip('4')}>Fit 4+</button>
          <button class="chip" type="button" aria-pressed={chip === '3'} onclick={() => chooseChip('3')}>Fit 3+</button>
          <button class="chip" type="button" aria-pressed={chip === 'unchecked'} onclick={() => chooseChip('unchecked')}>
            Not checked
          </button>
          <button class="chip" type="button" aria-pressed={chip === 'fresh'} onclick={() => chooseChip('fresh')}>
            New
          </button>
        </div>
        <span class="chips__filters">
          <button
            bind:this={filtersButton}
            class="chip"
            type="button"
            aria-expanded={filtersOpen}
            onclick={() => (filtersOpen = !filtersOpen)}
          >
            Filters{popoverCount > 0 ? ` ${popoverCount}` : ''}
          </button>
          {#if filtersOpen}
            <div
              class="filters"
              role="dialog"
              aria-label="Filters"
              use:overlay={{ onclose: () => (filtersOpen = false), ignore: filtersButton }}
            >
              <label>
                Posted
                <select class="control" bind:value={postedWithin} onchange={() => loadJobs({ silent: true })}>
                  <option value="any">Any time</option>
                  <option value="7">Past week</option>
                  <option value="30">Past month</option>
                  <option value="90">Past 90 days</option>
                </select>
              </label>
              <label>
                Location
                <select class="control" bind:value={location} onchange={() => loadJobs({ silent: true })}>
                  <option value="ALL">All locations</option>
                  {#each facets.locations as name (name)}
                    <option value={name}>{name}</option>
                  {/each}
                </select>
              </label>
              <label>
                Source
                <select class="control" bind:value={source} onchange={() => loadJobs({ silent: true })}>
                  <option value="ALL">All sources</option>
                  {#each facets.sources as name (name)}
                    <option value={name}>{sourceLabel(name)}</option>
                  {/each}
                </select>
              </label>
              <label>
                Company
                <select class="control" bind:value={company} onchange={() => loadJobs({ silent: true })}>
                  <option value="ALL">All companies</option>
                  {#each companyOptions as name (name)}
                    <option value={name}>{name}</option>
                  {/each}
                </select>
              </label>
              <label>
                Cover letter
                <select class="control" bind:value={hasLetter} onchange={() => loadJobs({ silent: true })}>
                  <option value="any">Any</option>
                  <option value="yes">Has one</option>
                  <option value="no">Needs one</option>
                </select>
              </label>
              {#if popoverCount > 0}
                <button class="btn btn--text" type="button" onclick={clearPopoverFilters}>Clear</button>
              {/if}
            </div>
          {/if}
        </span>
      </div>
      <div class="count">
        <span class="count__text">
          {shownCount} of {tabTotal}{#if tuckedAway > 0}&nbsp;· {tuckedAway} tucked away{/if}{#if cvState?.state === 'building'}&nbsp;· matching {cvState.embedded} of {cvState.total} roles{/if}
        </span>
        <span class="sort">
          <button
            bind:this={sortButton}
            class="sort__btn"
            type="button"
            aria-expanded={sortOpen}
            aria-haspopup="menu"
            title={cvBlocked ? cvReason : undefined}
            onclick={() => (sortOpen = !sortOpen)}
          >
            Sort: {sort === 'cv' ? 'CV match' : 'Fit'} ▾
          </button>
          {#if sortOpen}
            <div
              class="sort__menu"
              role="menu"
              aria-label="Sort roles"
              use:overlay={{ onclose: () => (sortOpen = false), ignore: sortButton }}
            >
              <button type="button" role="menuitemradio" aria-checked={sort === 'fit'} onclick={() => chooseSort('fit')}>
                Fit
              </button>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={sort === 'cv'}
                disabled={cvBlocked}
                title={cvReason || undefined}
                onclick={() => chooseSort('cv')}
              >
                CV match
              </button>
            </div>
          {/if}
        </span>
      </div>
      {#if truncated}
        <p class="count">Showing the latest {jobs.length} matches.</p>
      {/if}
      {#if queueNotice}
        <p class="count">{queueNotice}</p>
      {/if}
      {#if statusError}
        <p class="rail__error" role="alert">{statusError}</p>
      {/if}

      {#if showQuietBanner}
        <p class="quiet-banner" class:quiet-banner--error={quietExplanation.headlineError}>
          <span class="quiet-banner__text">{quietExplanation.headline}</span>
          <button type="button" onclick={() => (searchDetailsRequest += 1)}>Details</button>
          <button
            class="quiet-banner__dismiss"
            type="button"
            aria-label="Dismiss"
            onclick={() => (dismissedQuietRun = queueSummary?.lastSearch?.createdAt ?? '')}
          >
            ×
          </button>
        </p>
      {/if}
      <div class="rail__list">
        {#if loading}
          <div class="rail__hint"><LoadingBlock variant="inline" label="Loading roles…" /></div>
        {:else if error}
          <p class="rail__error" role="alert">{error}</p>
        {:else if !wide && tab === 'inbox' && total === 0 && !filtersNarrowing}
          {@render pipeline(false)}
        {:else if openJobs.length === 0 && tuckedJobs.length === 0}
          <p class="rail__hint">{emptyMessage()}</p>
        {:else}
          <ul class="list" class:list--busy={listRefreshing}>
            {#each openJobs as job (job.id)}
              <JobListItem
                {job}
                active={job.id === selectedId}
                fresh={isFromLatestSearch(job.createdAt, queueSummary?.lastSearch?.createdAt)}
                writing={writingIds.has(job.id)}
                busy={statusSaving}
                cvMode={cvActive}
                {scoreTitle}
                onselect={selectJob}
                onsave={(item) => applyStatus(item, 'saved')}
                onpass={(item) => applyStatus(item, 'passed')}
              />
            {/each}
            {#if tuckedJobs.length > 0 && !forceShowTucked}
              <li>
                <button class="tucked" type="button" aria-expanded={showTucked} onclick={() => (notAFitOpen = !notAFitOpen)}>
                  {showTucked ? 'Hide' : 'Show'} {tuckedJobs.length} roles that are not a fit
                </button>
              </li>
            {/if}
            {#if showTucked}
              {#each tuckedJobs as job (job.id)}
                <JobListItem
                  {job}
                  active={job.id === selectedId}
                  fresh={isFromLatestSearch(job.createdAt, queueSummary?.lastSearch?.createdAt)}
                  writing={writingIds.has(job.id)}
                  busy={statusSaving}
                  cvMode={cvActive}
                  {scoreTitle}
                  onselect={selectJob}
                  onsave={(item) => applyStatus(item, 'saved')}
                  onpass={(item) => applyStatus(item, 'passed')}
                />
              {/each}
            {/if}
          </ul>
        {/if}
      </div>
    </aside>

    <main class="reader">
      {#if wide && tab === 'inbox' && total === 0 && !loading && !error && !filtersNarrowing}
        {@render pipeline(true)}
      {:else if selected}
        {#key selected.id}
          <RoleDetail
            job={selected}
            {writing}
            statusBusy={statusSaving}
            canGoBack={true}
            onback={backToList}
            onstatus={(next) => applyStatus(selected, next)}
            onchange={mergeJob}
            onremove={handleRemoved}
            onqueued={handleCoverQueued}
            ondirty={(value) => (detailDirty = value)}
          />
        {/key}
      {:else}
        <p class="reader__empty">{loading ? 'Loading role…' : 'Select a role.'}</p>
      {/if}
    </main>
  </div>

  {#if addOpen}
    <div class="backdrop">
      <div
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-role-title"
        use:overlay={{ modal: true, onclose: requestCloseAdd }}
      >
        <h2 id="add-role-title">Add a role</h2>
        <p class="dialog__lead">Paste a posting you already found. It shows up in Jobs immediately.</p>
        <PasteJobForm
          embedded
          oncreated={handleCreated}
          oncancel={requestCloseAdd}
          ondirty={(value) => (addDirty = value)}
        />
      </div>
    </div>
  {/if}
</div>

{#snippet pipeline(inReader: boolean)}
  <div class="onboard" class:onboard--reader={inReader}>
    <h2>Start your pipeline</h2>
    <ol>
      <li><strong>Step 1</strong> — <a href="/profile" data-router-link>Complete Profile</a> (resume, job titles, boards)</li>
      <li><strong>Step 2</strong> — Tap <strong>Run search</strong> in the top bar</li>
      <li>
        <strong>Step 3</strong> — Open a role and write a cover letter, or
        <a href="/add" data-router-link>paste a role</a> you found elsewhere
      </li>
    </ol>
  </div>
{/snippet}

<style>
  .workspace {
    height: 100vh;
    height: 100dvh;
    overflow: hidden;
    min-height: 0;
    min-width: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    background: var(--bg);
  }

  .work {
    display: grid;
    grid-template-columns: minmax(280px, 400px) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
    min-width: 0;
  }

  .rail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    border-right: 1px solid var(--line);
    background: var(--panel);
  }

  .find {
    padding: 2px 12px 0;
  }

  .find input {
    width: 100%;
    border: 1px solid var(--line);
    background: var(--panel-2);
    border-radius: var(--radius);
    padding: 4px 8px;
  }

  .find input::placeholder {
    color: var(--ink-3);
  }

  .chips {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 2px 12px;
    min-width: 0;
  }

  .chips__scroll {
    display: flex;
    gap: 6px;
    min-width: 0;
    flex: 1;
    overflow-x: auto;
  }

  .chips__fade {
    -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
    mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
  }

  .chip {
    flex: none;
    border: 1px solid var(--line);
    background: none;
    border-radius: 99px;
    padding: 2px 10px;
    font-size: 12px;
    color: var(--ink-2);
    white-space: nowrap;
  }

  .chip[aria-pressed='true'] {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
    font-weight: 600;
  }

  .chips__filters {
    position: relative;
    flex: none;
  }

  .filters {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 20;
    width: 240px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }

  .filters label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--ink-2);
  }

  .count {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0;
    padding: 0 12px 2px;
    color: var(--ink-3);
    font-size: 12px;
    line-height: 1.2;
    min-width: 0;
  }

  .count__text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sort {
    position: relative;
    flex: none;
    margin-left: auto;
  }

  .sort__btn {
    border: 0;
    background: none;
    padding: 0;
    color: var(--ink-3);
    font-size: 12px;
    line-height: 1.2;
    white-space: nowrap;
  }

  .sort__menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 20;
    min-width: 148px;
    padding: 4px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }

  .sort__menu button {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 6px 8px;
    border-radius: var(--radius);
    color: var(--ink);
    font-size: 13px;
  }

  .sort__menu button[aria-checked='true'] {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .sort__menu button:disabled,
  .sort__menu button[aria-checked='true']:disabled {
    color: var(--ink-3);
    background: none;
  }

  .quiet-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
    margin: 0;
    padding: 8px 12px;
    color: var(--ink-3);
    font-size: 13px;
    line-height: 1.4;
    border-bottom: 1px solid var(--line);
  }

  .quiet-banner--error {
    color: var(--danger);
  }

  .quiet-banner__text {
    flex: 1 1 180px;
  }

  .quiet-banner button {
    border: 0;
    background: none;
    padding: 0;
    color: var(--accent);
    font-weight: 600;
    font-size: 13px;
  }

  .quiet-banner__dismiss {
    margin-left: auto;
    color: var(--ink-3);
    font-weight: 500;
  }

  .rail__list {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .rail__hint,
  .rail__error {
    margin: 0;
    padding: 16px 12px;
    color: var(--ink-3);
    font-size: 13px;
  }

  .rail__error {
    color: var(--danger);
  }

  .tucked {
    width: 100%;
    text-align: left;
    border: 0;
    border-bottom: 1px solid var(--line);
    background: none;
    padding: 10px 15px;
    color: var(--ink-3);
    font-size: 13px;
  }

  .tucked:hover {
    background: var(--panel-2);
    color: var(--ink);
  }

  .reader {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    background: var(--bg);
  }

  .reader__empty {
    margin: 0;
    padding: 48px 24px;
    color: var(--ink-3);
    text-align: center;
  }

  .onboard {
    padding: 28px 16px;
    color: var(--ink-2);
  }

  .onboard h2 {
    margin: 0 0 12px;
    font-size: 18px;
    color: var(--ink);
  }

  .onboard ol {
    margin: 0;
    padding-left: 18px;
    line-height: 1.55;
  }

  .onboard a {
    color: var(--accent);
    font-weight: 600;
  }

  .onboard--reader {
    max-width: 460px;
    margin: 48px auto;
  }

  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.55);
  }

  .dialog {
    width: min(560px, 100%);
    max-height: min(720px, calc(100dvh - 32px));
    overflow: auto;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: calc(var(--radius) + 2px);
    padding: 16px 16px 8px;
  }

  .dialog h2 {
    margin: 0 0 4px;
    font-size: 20px;
  }

  .dialog__lead {
    margin: 0 0 12px;
    color: var(--ink-2);
  }

  @media (max-width: 800px) {
    .work {
      grid-template-columns: minmax(0, 1fr);
    }

    .reading .work {
      grid-row: 1 / -1;
    }

    .rail {
      border-right: 0;
    }

    .reading :global(header.top) {
      display: none;
    }

    .reading .rail {
      display: none;
    }

    .workspace:not(.reading) .reader {
      display: none;
    }
  }
</style>
