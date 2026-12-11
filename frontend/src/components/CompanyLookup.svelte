<script lang="ts">
  import { lookupCompanyBoard, type BoardInput, type BoardLookupHit, type BoardSource } from '../lib/api';

  interface Props {
    disabled?: boolean;
    onadd: (board: BoardInput) => void;
  }

  let { disabled = false, onadd }: Props = $props();

  let query = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let message = $state<string | null>(null);
  let hits = $state<BoardLookupHit[]>([]);

  const sourceName: Record<BoardSource, string> = {
    greenhouse: 'Greenhouse',
    lever: 'Lever',
    ashby: 'Ashby',
  };

  function companyName(hit: BoardLookupHit): string {
    const typed = query.trim();
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(typed) && !typed.includes('://') && !typed.includes('.')) {
      return typed;
    }
    if (!typed.includes('://') && !typed.includes('/') && !typed.includes('.')) return typed;
    return hit.token
      .split(/[-_.]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }

  function roles(count: number): string {
    return count === 1 ? '1 open role' : `${count} open roles`;
  }

  function matches(count: number): string {
    return count === 1 ? '1 matches your titles' : `${count} match your titles`;
  }

  async function run(): Promise<void> {
    const next = query.trim();
    if (!next || busy || disabled) return;
    busy = true;
    error = null;
    message = null;
    hits = [];
    try {
      const result = await lookupCompanyBoard(next);
      hits = result.boards;
      message = result.message;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to look up that company';
    } finally {
      busy = false;
    }
  }

  function add(hit: BoardLookupHit): void {
    onadd({ source: hit.source, companyName: companyName(hit), boardToken: hit.token });
  }
</script>

<form
  class="lookup"
  onsubmit={(event) => {
    event.preventDefault();
    void run();
  }}
>
  <label class="field">
    <span class="field__label">Find a company board</span>
    <span class="field__hint">Type a company name, or paste a Greenhouse, Lever, or Ashby careers URL.</span>
    <span class="lookup__row">
      <input
        class="field__input"
        type="text"
        bind:value={query}
        placeholder="Linear"
        disabled={disabled || busy}
        autocomplete="off"
      />
      <button class="btn btn--ghost" type="submit" disabled={disabled || busy || !query.trim()}>
        {busy ? 'Looking…' : 'Look up'}
      </button>
    </span>
  </label>
  {#if error}
    <p class="form-error" role="alert">{error}</p>
  {/if}
  {#if message}
    <p class="lookup__empty">{message}</p>
  {/if}
  {#if hits.length > 0}
    <ul class="lookup__hits">
      {#each hits as hit (`${hit.source}:${hit.token}`)}
        <li class="lookup__hit">
          <span class="lookup__meta">
            <strong>{sourceName[hit.source]}</strong>
            <span>{hit.token}</span>
            <span>{roles(hit.openRoles)} · {matches(hit.titleMatches)}</span>
          </span>
          <button class="btn btn--ghost" type="button" disabled={disabled} onclick={() => add(hit)}>Add</button>
        </li>
      {/each}
    </ul>
  {/if}
</form>

<style>
  .lookup {
    margin: 0 0 16px;
  }

  .lookup__row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .lookup__row .field__input {
    flex: 1;
    min-width: 0;
  }

  .lookup__empty {
    margin: 8px 0 0;
    color: var(--ink-2);
    font-size: 13px;
    line-height: 1.45;
  }

  .lookup__hits {
    list-style: none;
    margin: 10px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .lookup__hit {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
  }

  .lookup__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    align-items: baseline;
    min-width: 0;
    font-size: 13px;
    line-height: 1.4;
    color: var(--ink-2);
  }

  .lookup__meta strong {
    color: var(--ink);
  }

  @media (max-width: 800px) {
    .lookup__row {
      flex-direction: column;
      align-items: stretch;
    }

    .lookup__hit {
      align-items: stretch;
    }

    .lookup__hit .btn {
      align-self: flex-start;
    }
  }
</style>
