<script lang="ts">
  import type { JobFacets } from '../lib/api';

  interface Props {
    query: string;
    status: string;
    fit: string;
    hasLetter: string;
    company: string;
    location: string;
    source: string;
    postedWithin: string;
    matched: number;
    total: number;
    tuckedAway: number;
    truncated: boolean;
    jobCount: number;
    facets: JobFacets;
    companyOptions: string[];
    filtersActive: boolean;
    advancedFiltersActive: boolean;
    activeFilterCount: number;
    sourceLabel: (value: string) => string;
    onqueryinput: () => void;
    onfilterchange: () => void;
    onclear: () => void;
  }

  let {
    query = $bindable(),
    status = $bindable(),
    fit = $bindable(),
    hasLetter = $bindable(),
    company = $bindable(),
    location = $bindable(),
    source = $bindable(),
    postedWithin = $bindable(),
    matched,
    total,
    tuckedAway,
    truncated,
    jobCount,
    facets,
    companyOptions,
    filtersActive,
    advancedFiltersActive,
    activeFilterCount,
    sourceLabel,
    onqueryinput,
    onfilterchange,
    onclear,
  }: Props = $props();
</script>

<p class="filters__label">Find in your list</p>

<input
  class="control control--search search"
  type="search"
  placeholder="Title, company, or location"
  aria-label="Search roles in list"
  bind:value={query}
  oninput={onqueryinput}
/>

<label class="filter filter--status">
  <span>Status</span>
  <select class="control" bind:value={status} onchange={onfilterchange}>
    <option value="active">Active</option>
    <option value="new">New</option>
    <option value="saved">Saved</option>
    <option value="applied">Applied</option>
    <option value="passed">Passed</option>
    <option value="all">All</option>
  </select>
</label>

<label class="filter filter--status">
  <span>Fit</span>
  <select class="control" bind:value={fit} onchange={onfilterchange}>
    <option value="any">Any fit</option>
    <option value="5">5 only</option>
    <option value="4">4 and up</option>
    <option value="3">3 and up</option>
    <option value="2">2 and up</option>
    <option value="unchecked">Not checked</option>
  </select>
</label>

<details class="filters-more">
  <summary class="filters-more__summary">
    <span>More filters</span>
    {#if advancedFiltersActive}
      <span class="filters-more__tag">{activeFilterCount} on</span>
    {:else if filtersActive && activeFilterCount > 0}
      <span class="filters-more__tag">{activeFilterCount} on</span>
    {/if}
  </summary>
  <div class="filters-more__body">
    <label class="filter">
      <span>Cover letter</span>
      <select class="control" bind:value={hasLetter} onchange={onfilterchange}>
        <option value="any">Any</option>
        <option value="yes">Has one</option>
        <option value="no">Needs one</option>
      </select>
    </label>
    <label class="filter">
      <span>Posted</span>
      <select class="control" bind:value={postedWithin} onchange={onfilterchange}>
        <option value="any">Any time</option>
        <option value="7">Past week</option>
        <option value="30">Past month</option>
        <option value="90">Past 90 days</option>
      </select>
    </label>
    <label class="filter">
      <span>Location</span>
      <select class="control" bind:value={location} onchange={onfilterchange}>
        <option value="ALL">All locations</option>
        {#each facets.locations as name (name)}
          <option value={name}>{name}</option>
        {/each}
      </select>
    </label>
    <label class="filter">
      <span>Source</span>
      <select class="control" bind:value={source} onchange={onfilterchange}>
        <option value="ALL">All sources</option>
        {#each facets.sources as name (name)}
          <option value={name}>{sourceLabel(name)}</option>
        {/each}
      </select>
    </label>
    <label class="filter">
      <span>Company</span>
      <select class="control" bind:value={company} onchange={onfilterchange}>
        <option value="ALL">All companies</option>
        {#each companyOptions as name (name)}
          <option value={name}>{name}</option>
        {/each}
      </select>
    </label>
  </div>
</details>

<p class="rail__count">
  <span>
    {matched} of {total}
    {#if tuckedAway > 0}
      · {tuckedAway} tucked away
    {/if}
  </span>
  {#if filtersActive}
    <button class="text-button" type="button" onclick={onclear}>Clear</button>
  {/if}
</p>
{#if truncated}
  <p class="rail__hint rail__hint--inline">Showing the latest {jobCount} matches.</p>
{/if}

<style>
  .filters__label {
    margin: 0 0 4px;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-faint);
  }

  .filter {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 8px;
  }

  .filter--status {
    margin-top: 10px;
  }

  .filter span {
    font-size: 12px;
    color: var(--ink-faint);
  }

  .filters-more {
    margin: 8px 0 0;
    border: none;
    border-radius: var(--radius);
    background: transparent;
    padding: 0;
  }

  .filters-more__summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 2px;
    font-size: 14px;
    font-weight: 500;
    color: var(--ink-muted);
    cursor: pointer;
    list-style: none;
  }

  .filters-more__tag {
    font-size: 12px;
    font-weight: 600;
    color: var(--accent);
  }

  .filters-more__summary::-webkit-details-marker {
    display: none;
  }

  .filters-more__body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 0 4px;
    border-top: 1px solid var(--separator);
    margin-top: 4px;
  }

  .rail__count {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin: 10px 0 0;
    font-size: 12px;
    color: var(--ink-faint);
  }

  .rail__hint {
    margin: 0;
    color: var(--ink-faint);
    font-size: 12px;
  }

  .rail__hint--inline {
    padding: 0;
    margin-top: 6px;
  }
</style>