<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchProfile,
    saveProfile,
    uploadResume,
    type BoardInput,
    type Profile,
    type ProfileSuggestions,
    type RemoteBoards,
    type SearchCadence,
  } from '../lib/api';
  import BoardEditor from './BoardEditor.svelte';
  import CompanyLookup from './CompanyLookup.svelte';
  import RemoteBoardToggles from './RemoteBoards.svelte';
  import LoadingBlock from './LoadingBlock.svelte';
  import InlineFeedback from './InlineFeedback.svelte';
  import SetupSteps from './SetupSteps.svelte';
  import { FIT_ACCOUNT_MESSAGE } from '../lib/searchPresentation';

  // The server reads this value as no region limit.
  const ANYWHERE = 'Anywhere';

  const DEFAULT_BOARDS: BoardInput[] = [
    { source: 'greenhouse', companyName: 'Cloudflare', boardToken: 'cloudflare' },
    { source: 'greenhouse', companyName: 'Vercel', boardToken: 'vercel' },
  ];

  let loading = $state(true);
  let saving = $state(false);
  let error = $state<string | null>(null);
  let savedNote = $state<string | null>(null);
  let titlesText = $state('');
  let skillsText = $state('');
  let excludeText = $state('');
  let locationsText = $state('');
  let remoteFromText = $state('');
  let remoteAnywhere = $state(true);
  let resume = $state('');
  let boards = $state<BoardInput[]>([]);
  let remoteBoards = $state<RemoteBoards>({ remotive: true, remoteok: true, himalayas: true });
  let searchCadence = $state<SearchCadence>('off');
  let aiAvailable = $state(true);
  let fitAccountError = $state(false);
  let suggested = $state<ProfileSuggestions | null>(null);
  let uploading = $state(false);

  const readiness = $derived.by(() => {
    const hasResume = resume.trim().length > 0;
    const hasTitles = splitList(titlesText).length > 0;
    const hasCompanyBoards = boards.some((b) => b.companyName.trim() && b.boardToken.trim());
    const hasRemote = remoteBoards.remotive || remoteBoards.remoteok || remoteBoards.himalayas;
    const hasBoards = hasCompanyBoards || hasRemote;
    const readyForSearch = hasTitles && hasBoards;
    const steps = [hasResume, hasTitles, hasBoards];
    const doneCount = steps.filter(Boolean).length;
    return { hasResume, hasTitles, hasBoards, readyForSearch, doneCount };
  });

  onMount(() => {
    void load();
  });

  function splitList(value: string): string[] {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const profile = await fetchProfile();
      applyProfile(profile);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load profile';
    } finally {
      loading = false;
    }
  }

  function applyProfile(profile: Profile): void {
    titlesText = profile.titleTerms.join(', ');
    skillsText = profile.skills.join(', ');
    excludeText = profile.excludeTerms.join(', ');
    locationsText = profile.locations.join(', ');
    const places = profile.remoteFrom.filter((place) => place.trim().toLowerCase() !== ANYWHERE.toLowerCase());
    remoteAnywhere = places.length === 0 || places.length < profile.remoteFrom.length;
    remoteFromText = remoteAnywhere ? '' : places.join(', ');
    resume = profile.resume;
    searchCadence = profile.searchCadence;
    aiAvailable = profile.aiAvailable;
    fitAccountError = profile.fitAccountError;
    suggested = profile.suggested;
    remoteBoards = { ...profile.remoteBoards };
    if (profile.boards.length > 0) {
      boards = profile.boards.map((board) => ({ ...board }));
    } else if (profile.configured) {
      boards = [{ source: 'greenhouse', companyName: '', boardToken: '' }];
    } else {
      boards = DEFAULT_BOARDS.map((board) => ({ ...board }));
    }
  }

  function payload(): Omit<Profile, 'configured' | 'aiAvailable' | 'fitAccountError' | 'suggested'> {
    return {
      resume,
      titleTerms: splitList(titlesText),
      skills: splitList(skillsText),
      excludeTerms: splitList(excludeText),
      locations: splitList(locationsText),
      remoteFrom: remoteAnywhere ? [ANYWHERE] : splitList(remoteFromText),
      boards: boards.filter((board) => board.companyName.trim() || board.boardToken.trim()),
      remoteBoards,
      searchCadence,
    };
  }

  async function save(): Promise<void> {
    if (saving) return;
    saving = true;
    error = null;
    savedNote = null;
    try {
      const profile = await saveProfile(payload());
      applyProfile(profile);
      savedNote = 'Profile saved.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save profile';
    } finally {
      saving = false;
    }
  }

  function alreadyListed(value: string, current: string): boolean {
    const key = value.trim().toLowerCase();
    return splitList(current).some((item) => item.toLowerCase() === key);
  }

  async function addSuggestion(kind: 'title' | 'skill', value: string): Promise<void> {
    if (kind === 'title') {
      if (alreadyListed(value, titlesText)) return;
      const next = splitList(titlesText);
      next.push(value);
      titlesText = next.join(', ');
    } else {
      if (alreadyListed(value, skillsText)) return;
      const next = splitList(skillsText);
      next.push(value);
      skillsText = next.join(', ');
    }
    await save();
  }

  function addLookedUpBoard(board: BoardInput): void {
    const key = `${board.source}:${board.boardToken.trim().toLowerCase()}`;
    const exists = boards.some((item) => `${item.source}:${item.boardToken.trim().toLowerCase()}` === key);
    if (exists) {
      savedNote = `${board.companyName} is already in your company boards.`;
      error = null;
      return;
    }
    const kept = boards.filter((item) => item.companyName.trim() || item.boardToken.trim());
    boards = [...kept, board];
    savedNote = `Added ${board.companyName}. Save profile to keep it.`;
    error = null;
  }

  async function onUpload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || uploading || saving) return;
    const name = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || name.endsWith('.pdf');
    const isText = file.type === 'text/plain' || name.endsWith('.txt');
    if (!isPdf && !isText) {
      error = 'Upload a PDF or a plain text file.';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      error = 'File must be 5 MB or smaller.';
      return;
    }
    uploading = true;
    error = null;
    savedNote = null;
    try {
      const profile = await uploadResume(await file.arrayBuffer(), isPdf ? 'application/pdf' : 'text/plain');
      resume = profile.resume;
      aiAvailable = profile.aiAvailable;
      fitAccountError = profile.fitAccountError;
      suggested = profile.suggested;
      savedNote = 'CV text extracted. Correct it here if anything looks wrong.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to read the CV file';
    } finally {
      uploading = false;
    }
  }
</script>

{#snippet suggestionRow(kind: 'title' | 'skill', items: string[], current: string)}
  {#if items.some((item) => !alreadyListed(item, current))}
    <div class="suggest">
      <p class="suggest__label">Suggested from your CV</p>
      <div class="suggest__list">
        {#each items as item (item)}
          {#if !alreadyListed(item, current)}
            <button
              class="btn btn--ghost suggest__add"
              type="button"
              disabled={saving || uploading}
              onclick={() => addSuggestion(kind, item)}
            >
              Add {item}
            </button>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
{/snippet}

<div class="profile-page page-scroll">
  <div class="profile">
    <h1 class="page-title">Profile</h1>
    <p class="page-lead">Three steps so Jobs can search boards and write cover letters.</p>

    {#if loading}
      <LoadingBlock variant="page" label="Loading profile…" />
    {:else}
      <SetupSteps {readiness} />
      <section class="form-group" aria-labelledby="resume-heading">
        <h2 id="resume-heading" class="form-group__title">CV</h2>
        {#if !resume.trim()}
          <p class="form-group__sub">Add a CV to turn on fit checks. Each new and saved role is compared with it automatically.</p>
        {:else}
          <p class="form-group__sub">Used for fit checks and cover letters. You can correct the text after an upload.</p>
        {/if}
        {#if !aiAvailable}
          <p class="form-group__sub">Fit checks and cover letters need an OpenRouter key on the server.</p>
        {/if}
        {#if fitAccountError}
          <p class="form-group__sub">{FIT_ACCOUNT_MESSAGE}</p>
        {/if}
        <p class="form-group__sub">The CV is sent to OpenRouter.</p>
        <label class="field">
          <textarea
            class="field__input profile__resume"
            bind:value={resume}
            placeholder="Paste your resume text here."
            disabled={saving || uploading}
            aria-label="Resume"
          ></textarea>
        </label>
        <label class="profile__upload">
          <span class="btn btn--ghost">{uploading ? 'Reading file…' : 'Upload PDF or text'}</span>
          <input
            type="file"
            accept="application/pdf,text/plain,.pdf,.txt"
            onchange={onUpload}
            disabled={saving || uploading}
          />
        </label>
        <p class="profile__upload-hint">PDF or plain text, up to 5 MB. A scanned PDF needs to be pasted instead.</p>
      </section>

      <section class="form-group" aria-labelledby="search-heading">
        <h2 id="search-heading" class="form-group__title">Search</h2>
        <p class="form-group__sub">Save here, then run search from Jobs, or let it run once a day.</p>

        <label class="field">
          <span class="field__label">Job titles</span>
          <span class="field__hint">Roles are saved only if the title matches one of these.</span>
          <input
            class="field__input"
            type="text"
            bind:value={titlesText}
            placeholder="frontend engineer, product designer"
            disabled={saving}
          />
        </label>
        {@render suggestionRow('title', suggested?.titleTerms ?? [], titlesText)}

        <label class="field">
          <span class="field__label">Skills</span>
          <span class="field__hint">Used to rank matches.</span>
          <input
            class="field__input"
            type="text"
            bind:value={skillsText}
            placeholder="typescript, react"
            disabled={saving}
          />
        </label>
        {@render suggestionRow('skill', suggested?.skills ?? [], skillsText)}

        <label class="field">
          <span class="field__label">Exclude</span>
          <span class="field__hint">Skip roles with these words in the title, e.g. intern, manager.</span>
          <input
            class="field__input"
            type="text"
            bind:value={excludeText}
            placeholder="intern, manager"
            disabled={saving}
          />
        </label>

        <label class="field">
          <span class="field__label">Locations</span>
          <input
            class="field__input"
            type="text"
            bind:value={locationsText}
            placeholder="Remote, Berlin, New York"
            disabled={saving}
          />
        </label>

        <div class="field">
          <span class="field__label" id="remote-from-label">Remote from</span>
          <span class="field__hint">Where you can work remotely from. Remote boards and LinkedIn search these places.</span>
          <label class="field__check">
            <input type="checkbox" bind:checked={remoteAnywhere} disabled={saving} />
            <span>Anywhere</span>
          </label>
          {#if !remoteAnywhere}
            <input
              class="field__input"
              type="text"
              aria-labelledby="remote-from-label"
              bind:value={remoteFromText}
              placeholder="Poland, European Union, Worldwide"
              disabled={saving}
            />
          {/if}
        </div>

        <label class="field">
          <span class="field__label">Automatic search</span>
          <select class="field__input" bind:value={searchCadence} disabled={saving}>
            <option value="off">Off</option>
            <option value="30m">Every 30 minutes</option>
            <option value="daily">Daily</option>
          </select>
        </label>

      </section>

      <section class="form-group" aria-labelledby="remote-heading">
        <h2 id="remote-heading" class="form-group__title">Remote job boards</h2>
        <RemoteBoardToggles
          boards={remoteBoards}
          disabled={saving}
          onchange={(next) => (remoteBoards = next)}
        />
      </section>

      <section class="form-group" aria-labelledby="sources-heading">
        <h2 id="sources-heading" class="form-group__title">Sources</h2>
        <CompanyLookup disabled={saving} onadd={addLookedUpBoard} />
        <BoardEditor boards={boards} disabled={saving} onchange={(next) => (boards = next)} />
        <p class="profile__adzuna">
          To search beyond these boards, set <code>ADZUNA_APP_ID</code> and <code>ADZUNA_APP_KEY</code> on the server.
        </p>
      </section>

      {#if error}
        <p class="form-error" role="alert">{error}</p>
      {/if}
      <InlineFeedback tone="success" message={savedNote} ondismiss={() => (savedNote = null)} />

      <footer class="profile__dock">
        {#if readiness.readyForSearch}
          <p class="profile__dock-note">Saved settings are used when you run search on Jobs.</p>
        {/if}
        <button class="btn btn--primary" class:btn--busy={saving} type="button" onclick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </footer>
    {/if}
  </div>
</div>

<style>
  .profile-page {
    background: var(--panel);
  }

  .profile {
    max-width: 640px;
    margin: 0 auto;
    padding: var(--page-gutter);
  }

  .profile__resume {
    min-height: 200px;
    resize: vertical;
    line-height: 1.55;
    background: var(--panel);
  }

  .profile__dock {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 12px;
    margin-top: 8px;
    padding: 10px 0 calc(10px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--line);
  }

  .profile__dock-note {
    margin: 0;
    font-size: 13px;
    color: var(--ink-2);
    text-align: center;
  }

  .profile :global(.form-group__title) {
    font-size: 18px;
    font-weight: 600;
  }

  .profile__adzuna {
    margin: 0 0 16px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--ink-3);
  }

  .profile__adzuna code {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .profile__upload {
    position: relative;
    display: inline-flex;
    margin-top: 8px;
  }

  .profile__upload input {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }

  .profile__upload-hint,
  .suggest__label {
    margin: 6px 0 0;
    font-size: 13px;
    line-height: 1.4;
    color: var(--ink-3);
  }

  .suggest {
    margin-top: 8px;
  }

  .suggest__list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }

  .suggest__add {
    font-size: 13px;
  }

  @media (max-width: 800px) {
    .profile {
      padding: 16px;
    }
  }

  .field__check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
  }

  .field__check input {
    width: 16px;
    height: 16px;
    margin: 0;
  }
</style>