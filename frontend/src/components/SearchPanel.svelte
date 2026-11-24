<script lang="ts">
  import { onMount } from 'svelte';
  import {
    fetchProfile,
    runSearch,
    saveProfile,
    type BoardInput,
    type Profile,
  } from '../lib/api';

  interface Props {
    onsearching: () => void;
    onclose?: () => void;
  }

  let { onsearching, onclose }: Props = $props();

  const DEFAULT_BOARDS: BoardInput[] = [
    { source: 'greenhouse', companyName: 'Cloudflare', boardToken: 'cloudflare' },
    { source: 'greenhouse', companyName: 'Vercel', boardToken: 'vercel' },
  ];

  let loading = $state(true);
  let saving = $state(false);
  let searching = $state(false);
  let error = $state<string | null>(null);
  let savedNote = $state<string | null>(null);
  let keywordsText = $state('');
  let locationsText = $state('');
  let resume = $state('');
  let boards = $state<BoardInput[]>([]);

  const busy = $derived(loading || saving || searching);

  onMount(() => {
    void load();
  });

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      const profile = await fetchProfile();
      keywordsText = profile.keywords.join(', ');
      locationsText = profile.locations.join(', ');
      resume = profile.resume;
      if (profile.boards.length > 0) {
        boards = profile.boards.map((board) => ({ ...board }));
      } else if (profile.configured) {
        boards = [{ source: 'greenhouse', companyName: '', boardToken: '' }];
      } else {
        boards = DEFAULT_BOARDS.map((board) => ({ ...board }));
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load search settings';
    } finally {
      loading = false;
    }
  }

  function splitList(value: string): string[] {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function addBoard(): void {
    boards = [...boards, { source: 'greenhouse', companyName: '', boardToken: '' }];
  }

  function removeBoard(index: number): void {
    boards = boards.filter((_, itemIndex) => itemIndex !== index);
  }

  function payload(): Omit<Profile, 'configured'> {
    return {
      resume,
      keywords: splitList(keywordsText),
      locations: splitList(locationsText),
      boards: boards.filter((board) => board.companyName.trim() || board.boardToken.trim()),
    };
  }

  async function saveOnly(): Promise<void> {
    if (busy) return;
    saving = true;
    error = null;
    savedNote = null;
    try {
      const profile = await saveProfile(payload());
      resume = profile.resume;
      savedNote = 'Settings saved.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save search settings';
    } finally {
      saving = false;
    }
  }

  async function findJobs(): Promise<void> {
    if (busy) return;
    searching = true;
    error = null;
    savedNote = null;
    try {
      await saveProfile(payload());
      await runSearch();
      onsearching();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to start search';
    } finally {
      searching = false;
    }
  }
</script>

<form class="panel" onsubmit={(event) => event.preventDefault()}>
  <header class="panel__head">
    <h1>Find roles that match you</h1>
    <p>
      Keywords and locations narrow company boards. A cover letter is written only when you ask for one,
      using the resume below.
    </p>
  </header>

  {#if loading}
    <p class="panel__hint">Loading your search settings…</p>
  {:else}
    <label class="field">
      <span class="field__label">Keywords</span>
      <input class="field__input" type="text" bind:value={keywordsText} placeholder="backend, typescript, product" disabled={busy} />
    </label>

    <label class="field">
      <span class="field__label">Locations</span>
      <input class="field__input" type="text" bind:value={locationsText} placeholder="Remote, Berlin, New York" disabled={busy} />
    </label>

    <div class="field">
      <div class="field__row">
        <span class="field__label">Company boards</span>
        <button class="text-button" type="button" onclick={addBoard} disabled={busy}>Add company</button>
      </div>
      <p class="field__help">
        Use the slug from the careers URL. Greenhouse <code>boards.greenhouse.io/cloudflare</code>,
        Lever <code>jobs.lever.co/spotify</code>, Ashby <code>jobs.ashbyhq.com/notion</code>.
      </p>
      {#each boards as _, index (index)}
        <div class="board">
          <select class="field__input" bind:value={boards[index].source} disabled={busy} aria-label="Board type">
            <option value="greenhouse">Greenhouse</option>
            <option value="lever">Lever</option>
            <option value="ashby">Ashby</option>
          </select>
          <input class="field__input" type="text" bind:value={boards[index].companyName} placeholder="Company" disabled={busy} aria-label="Company name" />
          <input class="field__input" type="text" bind:value={boards[index].boardToken} placeholder="Board token" disabled={busy} aria-label="Board token" />
          <button class="text-button" type="button" onclick={() => removeBoard(index)} disabled={busy}>Remove</button>
        </div>
      {/each}
    </div>

    <label class="field">
      <span class="field__label">Resume</span>
      <textarea class="field__input panel__resume" bind:value={resume} placeholder="Paste the resume cover letters should be based on." disabled={busy}></textarea>
    </label>

    {#if error}
      <p class="panel__error" role="alert">{error}</p>
    {/if}
    {#if savedNote}
      <p class="panel__note">{savedNote}</p>
    {/if}

    <div class="panel__actions">
      <button class="btn btn--primary" type="button" onclick={findJobs} disabled={busy}>
        {searching ? 'Starting search…' : 'Find jobs'}
      </button>
      <button class="btn btn--ghost" type="button" onclick={saveOnly} disabled={busy}>
        {saving ? 'Saving…' : 'Save settings'}
      </button>
      {#if onclose}
        <button class="btn btn--ghost" type="button" onclick={onclose} disabled={busy}>Close</button>
      {/if}
    </div>
  {/if}
</form>

<style>
  .panel {
    max-width: 760px;
    margin: 0 auto;
    padding: 36px 28px 72px;
  }

  .panel__head h1 {
    margin: 0 0 8px;
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.2;
  }

  .panel__head p {
    margin: 0 0 22px;
    color: var(--ink-muted);
    font-size: 15px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 16px;
  }

  .field__row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }

  .field__label {
    font-size: 13px;
    font-weight: 600;
  }

  .field__help {
    margin: 0;
    color: var(--ink-faint);
    font-size: 13px;
    line-height: 1.5;
  }

  .field__help code {
    font-family: var(--font-mono);
    font-size: 12px;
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

  .board {
    display: grid;
    grid-template-columns: 130px 1fr 1fr auto;
    gap: 8px;
    align-items: center;
  }

  .panel__resume {
    min-height: 160px;
    resize: vertical;
    line-height: 1.5;
  }

  .panel__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .panel__hint,
  .panel__note {
    color: var(--ink-muted);
    font-size: 14px;
  }

  .panel__error {
    margin: 0 0 14px;
    padding: 8px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    border-radius: 8px;
    font-size: 13px;
  }

  .text-button {
    border: none;
    background: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .text-button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  @media (max-width: 800px) {
    .panel {
      padding: 24px 16px 48px;
    }

    .board {
      grid-template-columns: 1fr;
    }
  }
</style>
